import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { rerunRunItem, refreshRunCounts, mapRunItem, EMPTY_GENERATOR_INPUT_ERROR } from '@/lib/run-utils';
import { guardAdmin } from '@/lib/current-user';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 重新运行单个 case，并覆盖该 run 里的既有明细。
 *
 * 直接调用 lib 里的评测函数写库（与正式跑批同一口径），不再在服务端 fetch 自己的
 * single-case-eval / overwrite 接口——那样内部请求不带 cookie 必然 401，且 caseId 语义对不上。
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; caseId: string }> }
) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  const { id: runId, caseId } = await params;

  const run = await queryOne<Record<string, unknown>>(
    'select * from jotl97ayswo1_evaluation_runs where id = $1',
    [runId]
  );
  if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });

  // caseId 既可能是 case_db_id（UUID）也可能是 sample_id（如 case_914_35）
  const item = await queryOne<Record<string, unknown>>(
    UUID_RE.test(caseId)
      ? `select * from jotl97ayswo1_evaluation_run_items where run_id = $1 and case_db_id = $2 limit 1`
      : `select * from jotl97ayswo1_evaluation_run_items where run_id = $1 and case_id = $2 order by created_at desc limit 1`,
    [runId, caseId]
  );
  if (!item) return NextResponse.json({ error: '该 run 下没有这个 case 的明细' }, { status: 404 });

  // 正在跑批中的 run 不要重跑，避免和后台 worker 同时写同一行
  if (run.status === 'running') {
    return NextResponse.json({ error: '该运行仍在进行中，请等运行结束后再重新运行' }, { status: 409 });
  }

  const outcome = await rerunRunItem(run, item);
  if (!outcome.ran) {
    return NextResponse.json({ error: outcome.error || '重新运行失败' }, { status: 400 });
  }

  const run2 = await refreshRunCounts(runId);
  const updated = await queryOne<Record<string, unknown>>(
    'select * from jotl97ayswo1_evaluation_run_items where id = $1',
    [item.id]
  );

  return NextResponse.json({
    success: true,
    run: run2,
    item: updated ? mapRunItem(updated) : null,
    // 评测跑通但结果仍是「运行失败」（如空生成输入）时，把原因带回给前端提示
    warning: outcome.verdictCode === '!' ? (outcome.error || EMPTY_GENERATOR_INPUT_ERROR) : null,
  });
}
