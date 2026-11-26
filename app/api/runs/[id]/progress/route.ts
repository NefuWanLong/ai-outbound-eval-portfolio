import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { guardMember } from '@/lib/current-user';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  const run = await queryOne<Record<string, unknown>>(
    `select
       r.id,
       r.status,
       r.total_cases,
       r.testable_cases,
       r.actual_run_cases,
       r.matched_cases,
       r.mismatched_cases,
       r.undecided_cases,
       r.parse_failed_cases,
       r.api_failed_cases,
       r.skipped_cases,
       r.accuracy,
       r.started_at,
       r.finished_at,
       count(i.*)::int as item_count,
       count(*) filter (where i.status = 'running')::int as running_items,
       count(*) filter (where i.status = 'retrying')::int as retrying_items,
       count(*) filter (where i.status = 'pending')::int as pending_items,
       count(*) filter (where i.status = 'completed')::int as completed_items,
       count(*) filter (where i.status = 'parse_failed')::int as parse_failed_items,
       count(*) filter (where i.status = 'failed')::int as failed_items,
       -- 运行失败（!）= 调用失败 + 评审无输出 / 解析失败（SQL 粗口径，与 refreshRunCounts 一致）
       count(*) filter (where i.status in ('failed','parse_failed'))::int as run_failed_items,
       -- 无法评测（/）= 评审结论为 /（评审判定不可评测 / 无可评对象）；失败项不在其中
       count(*) filter (where i.status not in ('failed','parse_failed') and coalesce(i.judge_verdict, case when i.matched is true then '1' when i.matched is false then '0' else '/' end) = '/')::int as unscorable_items,
       -- 停止运行后未执行的 case：与「已结算」并列，但不算成功也不算失败
       count(*) filter (where i.status = 'skipped')::int as skipped_items,
       count(*) filter (where i.status not in ('failed','parse_failed') and coalesce(i.judge_verdict, case when i.matched is true then '1' when i.matched is false then '0' else '-1' end) = '1')::int as matched_items,
       count(*) filter (where i.status not in ('failed','parse_failed') and coalesce(i.judge_verdict, case when i.matched is true then '1' when i.matched is false then '0' else '/' end) = '0')::int as mismatched_items,
       -- 五态判定码口径（与 lib/verdict.ts / run-utils 的读取路径一致）：
       -- 判定码优先，旧数据按 matched 反推；失败 / parse_failed 一律算「! 运行失败」（见 run_failed_items），
       -- 其余 judge_verdict = '/' 的算「/ 无法评测」
       count(*) filter (where i.status not in ('failed','parse_failed') and coalesce(i.judge_verdict, case when i.matched is true then '1' when i.matched is false then '0' else '/' end) = '-1')::int as undecided_items
     from jotl97ayswo1_evaluation_runs r
     left join jotl97ayswo1_evaluation_run_items i on i.run_id = r.id
     where r.id = $1
     group by r.id`,
    [id]
  );

  if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });

  return NextResponse.json({
    run: {
      id: String(run.id),
      status: String(run.status),
      totalCases: Number(run.total_cases || 0),
      testableCases: Number(run.testable_cases || 0),
      actualRunCases: Number(run.actual_run_cases || 0),
      matchedCases: Number(run.matched_cases || 0),
      mismatchedCases: Number(run.mismatched_cases || 0),
      undecidedCases: Number(run.undecided_cases || 0),
      parseFailedCases: Number(run.parse_failed_cases || 0),
      apiFailedCases: Number(run.api_failed_cases || 0),
      skippedCases: Number(run.skipped_cases || 0),
      accuracy: run.accuracy === null ? null : Number(run.accuracy),
      startedAt: run.started_at ? String(run.started_at) : null,
      finishedAt: run.finished_at ? String(run.finished_at) : null,
    },
    progress: {
      total: Number(run.item_count || 0),
      running: Number(run.running_items || 0) + Number(run.retrying_items || 0),
      pending: Number(run.pending_items || 0),
      completed: Number(run.completed_items || 0),
      matched: Number(run.matched_items || 0),
      mismatched: Number(run.mismatched_items || 0),
      undecided: Number(run.undecided_items || 0),
      parseFailed: Number(run.parse_failed_items || 0),
      failed: Number(run.failed_items || 0),
      /** 运行失败（!）= parseFailed + failed，不计入通过率 */
      runFailed: Number(run.run_failed_items || 0),
      /** 无法评测（/）：评审判定不可评测 / 无可评对象，不计入通过率 */
      unscorable: Number(run.unscorable_items || 0),
      /** 停止后未执行的 case（既非完成也非失败） */
      skipped: Number(run.skipped_items || 0),
    },
  });
}
