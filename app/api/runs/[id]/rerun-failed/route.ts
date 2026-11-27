import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { rerunRunItem, listFailedRunItems, refreshRunCounts, mapWithConcurrency } from '@/lib/run-utils';
import { guardAdmin } from '@/lib/current-user';

/**
 * 批量重新运行当前 run 下所有运行失败（判定码 !）的 case，覆盖原有结果。
 *
 * 直接调用 lib 里的评测函数写库（与正式跑批同一口径），不再在服务端 fetch 自己的接口。
 * 按 run 自身的 concurrency 配置并发执行。
 *
 * 注意：失败原因若是「生成模型输入为空」（开场白 case）这类数据问题，重跑必然再次失败，
 * 这类结果会在 notFixable 计数里单独列出，方便用户区分「网络抖动」和「数据本身不可跑」。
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

  if (run.status === 'running') {
    return NextResponse.json({ error: '该运行仍在进行中，请等运行结束后再重新运行' }, { status: 409 });
  }

  const failedItems = await listFailedRunItems(runId);
  if (failedItems.length === 0) {
    return NextResponse.json({ success: true, message: '没有需要重新运行的失败用例', rerunCount: 0, successCount: 0, failCount: 0, notFixableCount: 0, results: [] });
  }

  const concurrency = Math.max(1, Math.min(10, Number(run.concurrency) || 1));

  const outcomes = await mapWithConcurrency(failedItems, concurrency, (item) => rerunRunItem(run, item));

  // 重跑后判定码不是 ! 的 = 真正修好了（1 / 0 / -1 / / 都算跑通）
  const fixed = outcomes.filter((o) => o.ran && o.verdictCode !== '!');
  // 跑了但仍是 ! ：多为数据本身问题（空生成输入、评审解析失败等）
  const stillFailed = outcomes.filter((o) => o.ran && o.verdictCode === '!');
  // 没跑起来（case 不存在 / Prompt 版本丢了等）
  const notRun = outcomes.filter((o) => !o.ran);

  const run2 = await refreshRunCounts(runId);

  return NextResponse.json({
    success: true,
    message: `重新运行完成：修复成功 ${fixed.length} 个，仍失败 ${stillFailed.length + notRun.length} 个`,
    rerunCount: failedItems.length,
    successCount: fixed.length,
    failCount: stillFailed.length + notRun.length,
    notFixableCount: stillFailed.length,
    results: outcomes.map((o) => ({ caseId: o.caseId, caseDbId: o.itemId, ran: o.ran, status: o.status, verdictCode: o.verdictCode, error: o.error })),
    run: run2,
  });
}
