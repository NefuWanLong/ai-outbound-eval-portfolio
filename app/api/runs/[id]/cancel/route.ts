import { NextResponse } from 'next/server';
import { guardMember } from '@/lib/current-user';
import { requestRunCancel } from '@/lib/run-cancel';
import { query, queryOne } from '@/lib/db';

/**
 * 停止运行：把取消请求落库（cancel_requested=true，status='cancelled'）。
 *
 * 为什么必须落库：Next.js 会把每个 route handler 单独打包，模块级变量不共享，
 * 之前只用进程内 Set 时，这里写入的标记 worker 读不到，点了停止等于没点。
 * 现在 DB 是权威信号，worker 每处理一个 case 前查一次；进程内 Set 只作同进程快速通道。
 *
 * 已在途的模型调用无法中断，会自然结算；结算完成后 run 的统计会刷新，未跑的 case 记 skipped。
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  if (!id) return NextResponse.json({ error: 'run id is required' }, { status: 400 });

  const run = await queryOne<Record<string, unknown>>(
    'select id, status from jotl97ayswo1_evaluation_runs where id = $1',
    [id]
  );
  if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });

  const status = String(run.status);
  if (status !== 'running' && status !== 'pending') {
    // 已经结束（completed / failed / cancelled），无需再停
    return NextResponse.json({ ok: true, status, alreadyFinished: true });
  }

  // 权威信号：落库。worker 下一次 case 检查时就会读到。
  // status 直接置 cancelled：即使 worker 所在进程已重启/挂掉，最终状态也是对的。
  // 之后 worker 结算完会再刷新一次统计（refreshRunCounts 保留 cancelled 状态）。
  await query(
    `update jotl97ayswo1_evaluation_runs
     set cancel_requested = true, status = 'cancelled', finished_at = now()
     where id = $1 and status in ('running', 'pending')`,
    [id]
  );

  // 同进程快速通道：worker 与 cancel 路由在同一进程时能立即命中（少一次 DB 往返）
  requestRunCancel(id);

  // 没有在途调用（worker 刚好在 case 之间 / 已不在本进程）时，直接把剩余 pending 标 skipped，
  // 避免 run 看起来「还有一堆没跑」。有在途调用则交给 worker 结算，保证统计准确。
  const inflight = await queryOne<{ n: number }>(
    `select count(*)::int as n from jotl97ayswo1_evaluation_run_items
     where run_id = $1 and status in ('running', 'retrying')`,
    [id]
  );
  if (Number(inflight?.n || 0) === 0) {
    await query(
      `update jotl97ayswo1_evaluation_run_items set status = 'skipped'
       where run_id = $1 and status = 'pending'`,
      [id]
    );
  }

  return NextResponse.json({ ok: true, status: 'stopping' });
}
