import { NextResponse } from 'next/server';
import { queryOne, query } from '@/lib/db';
import { mapRunItem, refreshRunCounts } from '@/lib/run-utils';
import { guardAdmin } from '@/lib/current-user';
import { coerceVerdictCode, matchedToCode, type RunFailedReason, type UnscorableReason, type VerdictCode } from '@/lib/verdict';

/**
 * 用重测结果覆盖 run 里该 case 的既有明细。
 *
 * 「重新测试此 case」跑完只是临时展示（不落库）；点「覆盖本次结果」时把
 * 临时结果写回 evaluation_run_items 的对应行（generator/judge 输出、matched、
 * status、耗时等），再重算该 run 的判定分布计数，让列表/矩阵/汇总立即反映新结论。
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; caseId: string }> }
) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  const { id, caseId } = await params;
  const body = await request.json().catch(() => ({}));
  const result = body?.result;
  if (!result || typeof result !== 'object') {
    return NextResponse.json({ error: '缺少重测结果 result' }, { status: 400 });
  }

  // 判断caseId是UUID格式(对应case_db_id)还是普通文本(对应case_id)
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const isUuid = uuidRegex.test(caseId);

  const item = await queryOne<{ id: string }>(
    isUuid
      ? 'select id from jotl97ayswo1_evaluation_run_items where run_id = $1 and case_db_id = $2 limit 1'
      : 'select id from jotl97ayswo1_evaluation_run_items where run_id = $1 and case_id = $2 limit 1',
    [id, caseId]
  );
  if (!item) return NextResponse.json({ error: '该 run 下没有这个 case 的明细' }, { status: 404 });

  const generatorOutput = result.generatorOutput != null ? String(result.generatorOutput) : null;
  const judgeOutput = result.judgeOutput != null ? String(result.judgeOutput) : null;
  const status = ['completed', 'failed', 'parse_failed'].includes(String(result.status)) ? String(result.status) : 'completed';
  // 判定码是权威存储值：优先取重测返回的 verdictCode（单 case 评测已按五态口径给出），
  // 缺省时按 matched 反推。失败（调用失败 / 评审无输出 / 解析失败）= `!` 运行失败；
  // 评判对象为空 = `/` 无法评测——与写入路径 processEvaluationRun 的口径一致。
  // 注意：status 只看 parse_failed 不够区分「无可评对象」与「运行失败」，所以以 verdictCode 为准。
  const resultCode: VerdictCode | null = result.verdictCode === '!' ? '!' : coerceVerdictCode(result.verdictCode);
  const verdictCode: VerdictCode =
    status === 'failed'
      ? '!'
      : (resultCode ?? (status === 'parse_failed' ? '!' : matchedToCode(result.matched === true ? true : result.matched === false ? false : null)));
  const matched =
    verdictCode === '1' ? true : verdictCode === '0' ? false : null;

  await query(
    `update jotl97ayswo1_evaluation_run_items set
       raw_model_output = $3,
       generator_output = $3,
       generator_matched = $4,
       judge_output = $5,
       judge_score = $6,
       judge_verdict = $12,
       predicted_label = $3,
       matched = $7,
       status = $8,
       latency_ms = $9,
       retry_attempts = $10,
       error_message = $11
     where id = $2`,
    [
      item.id,
      generatorOutput,
      result.generatorMatched === true ? true : result.generatorMatched === false ? false : null,
      judgeOutput,
      typeof result.judgeScore === 'number' ? result.judgeScore : null,
      matched,
      status,
      Number.isFinite(Number(result.latencyMs)) ? Math.round(Number(result.latencyMs)) : null,
      Number.isFinite(Number(result.retryAttempts)) ? Math.round(Number(result.retryAttempts)) : 0,
      result.errorMessage ? String(result.errorMessage) : null,
      verdictCode,
    ]
  );

  // 重算该 run 的判定分布（matched/mismatched/失败计数与准确率），列表与矩阵立即生效
  const run = await refreshRunCounts(id);

  const updated = await queryOne<Record<string, unknown>>(
    `select i.* from jotl97ayswo1_evaluation_run_items i where i.id = $1`,
    [item.id]
  );

  return NextResponse.json({
    run,
    item: updated ? { ...mapRunItem(updated) } : null,
  });
}
