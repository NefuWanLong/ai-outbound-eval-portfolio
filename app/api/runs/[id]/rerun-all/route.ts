import { NextResponse } from 'next/server';
import { query, queryOne, queryRows } from '@/lib/db';
import { rerunRunItem, refreshRunCounts, mapWithConcurrency, checkStaleRun, finalizeStaleRun, type RerunOutcome } from '@/lib/run-utils';
import { guardAdmin } from '@/lib/current-user';

/**
 * 重新运行当前 run 的全部 case（整批重跑），覆盖原有结果。
 *
 * 与 rerun-failed 同一套机制：明细一次性标 running → run 置回 running → 后台并发执行，
 * 接口立即返回，不等整批跑完（整批可能上百个 case、每个两次模型调用，同步等待必然超时）。
 * 前端沿用既有的进度轮询观察「运行中 → 出结果」，「强制停止」在重跑期间同样可用。
 *
 * 适用场景：换模型 / 换 Prompt 后在同一批次上重测、停止后的批次整批补跑、对整批结果存疑时全量重测。
 * 人工核验字段（manual_verdict / manual_comment）不会被覆盖。
 *
 * 每条 case 发起前重查 run 状态：用户中途「强制停止」后（status='cancelled'）不再发起新的评测，
 * 已在途的自然结算（与主跑批的取消语义一致）；此时不再把 run 收尾成 completed，
 * 保留 cancel 写下的 cancelled 状态，只刷新统计数字。
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  const { id: runId } = await params;

  const run = await queryOne<Record<string, unknown>>(
    'select * from jotl97ayswo1_evaluation_runs where id = $1',
    [runId]
  );
  if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });

  if (run.status === 'running' || run.status === 'pending') {
    const stale = await checkStaleRun(run);
    if (stale.isStale) {
      await finalizeStaleRun(runId);
    } else {
      // 真有 worker 在跑（或在宽限期内）：不能同时写同一批明细
      return NextResponse.json({ error: '该运行仍在进行中，请等运行结束后再重新运行' }, { status: 409 });
    }
  }

  // 全量明细：已出结果的 + 未执行（skipped）的都重跑；在途明细理论上不该存在（上面已收尾），这里兜底排除
  const allItems = await queryRows<Record<string, unknown>>(
    `select id, case_db_id, case_id, status
     from jotl97ayswo1_evaluation_run_items
     where run_id = $1
     order by created_at asc`,
    [runId]
  );
  const targets = allItems.filter((item) => !['pending', 'running', 'retrying'].includes(String(item.status)));
  if (targets.length === 0) {
    return NextResponse.json({ success: true, message: '该批次没有可重新运行的 case', rerunCount: 0 });
  }

  const concurrency = Math.max(1, Math.min(10, Number(run.concurrency) || 1));
  const itemIds = targets.map((item) => String(item.id));

  // 记住每条明细重跑前的状态：rerunRunItem 对数据不完整的 case（如开场白无生成输入）会在
  // 标 running 之前直接放弃（ran=false），这类明细必须恢复原状态（通常是 skipped = 未参与），
  // 否则批量 UPDATE 留下的 running 永远没人收尾，又变成僵尸明细。
  const statusBefore = new Map<string, string>();
  targets.forEach((item) => statusBefore.set(String(item.id), String(item.status)));

  // 1) 目标明细一次性全部标 running：用户点完立刻刷新就能看到「运行中」（单条 SQL，避免几百条并发写打满连接池）
  await query(
    `update jotl97ayswo1_evaluation_run_items
     set status = 'running', error_message = null
     where id = any($1::uuid[])`,
    [itemIds]
  );
  // 2) run 置回 running：复用进度轮询 / 统计口径；同时允许用户中途「强制停止」
  await query(
    `update jotl97ayswo1_evaluation_runs set status = 'running', finished_at = null where id = $1`,
    [runId]
  );

  // 3) 后台并发执行，不阻塞响应
  void (async () => {
    let cancelled = false;
    const outcomes = await mapWithConcurrency(targets, concurrency, async (item) => {
      // 每条 case 发起前重查 run 状态：被「强制停止」后不再发起新的评测（与主跑批取消语义一致）
      const fresh = await queryOne<{ status: string }>(
        'select status from jotl97ayswo1_evaluation_runs where id = $1',
        [runId]
      );
      if (!fresh || fresh.status !== 'running') {
        cancelled = true;
        return {
          itemId: String(item.id),
          caseId: String(item.case_id),
          ran: false,
          status: null,
          verdictCode: null,
          error: '运行已被停止',
        } satisfies RerunOutcome;
      }
      try {
        return await rerunRunItem(run, item);
      } catch (error) {
        // 单条异常不能拖垮整批：标 failed + 原因，继续下一条
        return {
          itemId: String(item.id),
          caseId: String(item.case_id),
          ran: false,
          status: null,
          verdictCode: null,
          error: error instanceof Error ? error.message : String(error),
        } satisfies RerunOutcome;
      }
    });

    // ran=false 的明细（数据不完整 / case 丢失 / 停止后未发起）：恢复重跑前的状态并记录原因。
    // 带 status='running' 守卫：强制停止时 cancel 路由已把这些标成 failed，不能再覆盖 cancel 的终态。
    // 注意 tsconfig target < ES2015，不要对 Map/Set 用 for...of，用下标循环。
    const untouched = outcomes.filter((o) => !o.ran);
    for (let i = 0; i < untouched.length; i += 1) {
      const outcome = untouched[i];
      const restore = statusBefore.get(outcome.itemId) || 'skipped';
      await query(
        `update jotl97ayswo1_evaluation_run_items
         set status = $3,
             error_message = $2,
             judge_verdict = case when $3 in ('failed', 'parse_failed') then '!' else null end
         where id = $1 and status = 'running'`,
        [outcome.itemId, `未重新运行: ${outcome.error || '未知原因'}`, restore]
      ).catch(() => null);
    }

    const ran = outcomes.filter((o) => o.ran).length;
    console.log(`[rerun-all] run=${runId} total=${outcomes.length} ran=${ran} notRun=${outcomes.length - ran} cancelled=${cancelled}`);
    // 被「强制停止」时不覆盖 cancel 路由已写好的 cancelled 终态，只刷新统计数字
    await refreshRunCounts(runId, cancelled ? undefined : 'completed');
  })().catch(async (error) => {
    console.error('[rerun-all] background batch failed', error);
    // 兜底：把仍停在 running 的明细落成 failed，避免再制造僵尸明细
    await query(
      `update jotl97ayswo1_evaluation_run_items
       set status = 'failed', error_message = $2, judge_verdict = '!'
       where run_id = $1 and status in ('running', 'retrying')`,
      [runId, `整批重新运行异常: ${error instanceof Error ? error.message : String(error)}`]
    ).catch(() => null);
    await refreshRunCounts(runId, 'completed').catch(() => null);
  });

  return NextResponse.json({
    success: true,
    message: `已开始重新运行整批 ${targets.length} 个 case，页面会自动刷新进度`,
    rerunCount: targets.length,
    async: true,
  });
}
