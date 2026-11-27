import { NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { rerunRunItem, listFailedRunItems, refreshRunCounts, mapWithConcurrency, checkStaleRun, finalizeStaleRun, type RerunOutcome } from '@/lib/run-utils';
import { guardAdmin } from '@/lib/current-user';

/**
 * 批量重新运行当前 run 下所有运行失败（判定码 !）的 case，覆盖原有结果。
 *
 * 执行方式：把目标明细先全部标成 running，然后在后台并发执行（沿用 run 自身的 concurrency），
 * 接口立即返回——不等整批跑完。原因：一批失败 case 动辄上百个、每个都要调两次模型，
 * 同步等待必然撞上网关 / 浏览器请求超时；用户也更需要「点一下马上看到状态变成运行中、
 * 列表在跑」的体验，而不是盯着一个转几十分钟的按钮。
 *
 * 状态约定：重跑期间 run 置回 running（进度轮询 / 「停止运行」等已有逻辑都能直接复用），
 * 全部跑完后 refreshRunCounts 收尾为 completed。
 *
 * 注意：失败原因若是「生成模型输入为空」（开场白 case）这类数据问题，重跑必然再次失败，
 * 这类结果会在结果里单独标注 notFixable，方便用户区分「网络抖动」和「数据本身不可跑」。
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

  const failedItems = await listFailedRunItems(runId);
  if (failedItems.length === 0) {
    return NextResponse.json({ success: true, message: '没有需要重新运行的失败用例', rerunCount: 0, results: [] });
  }

  // 僵尸 run 收尾时可能把 pending 明细标成了 skipped；这些 case 用户也需要跑。
  // 但「运行所有失败 case」的语义是只跑失败的，skipped 不在这里处理（用户可单条重跑）。
  const concurrency = Math.max(1, Math.min(10, Number(run.concurrency) || 1));

  // 1) 目标明细一次性全部标 running：用户点完立刻刷新就能看到「运行中」，不再是「运行失败」
  //    （一条 SQL 完成，不要逐条 UPDATE——几百条并发写会瞬间打满连接池）
  const itemIds = failedItems.map((item) => String(item.id));
  await query(
    `update jotl97ayswo1_evaluation_run_items
     set status = 'running', error_message = null
     where id = any($1::text[])`,
    [itemIds]
  );
  // 2) run 置回 running：复用进度轮询 / 统计口径；同时允许用户中途「停止运行」
  await query(
    `update jotl97ayswo1_evaluation_runs set status = 'running', finished_at = null where id = $1`,
    [runId]
  );

  // 3) 后台并发执行，不阻塞响应
  void (async () => {
    const outcomes = await mapWithConcurrency(failedItems, concurrency, async (item) => {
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
    const fixed = outcomes.filter((o) => o.ran && o.verdictCode !== '!').length;
    const stillFailed = outcomes.filter((o) => o.ran && o.verdictCode === '!').length;
    const notRun = outcomes.filter((o) => !o.ran).length;
    console.log(`[rerun-failed] run=${runId} total=${outcomes.length} fixed=${fixed} stillFailed=${stillFailed} notRun=${notRun}`);
    await refreshRunCounts(runId, 'completed');
  })().catch(async (error) => {
    console.error('[rerun-failed] background batch failed', error);
    // 兜底：把仍停在 running 的明细落成 failed，避免再制造僵尸明细
    await query(
      `update jotl97ayswo1_evaluation_run_items
       set status = 'failed', error_message = $2, judge_verdict = '!'
       where run_id = $1 and status in ('running', 'retrying')`,
      [runId, `批量重新运行异常: ${error instanceof Error ? error.message : String(error)}`]
    ).catch(() => null);
    await refreshRunCounts(runId, 'completed').catch(() => null);
  });

  return NextResponse.json({
    success: true,
    message: `已开始重新运行 ${failedItems.length} 个失败用例，页面会自动刷新进度`,
    rerunCount: failedItems.length,
    async: true,
  });
}
