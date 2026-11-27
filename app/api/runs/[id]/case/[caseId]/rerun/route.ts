import { NextResponse } from 'next/server';
import { queryOne, query } from '@/lib/db';
import { runSingleCaseEvaluation, refreshRunCounts, toRunRecord } from '@/lib/run-utils';
import { guardAdmin } from '@/lib/current-user';
import { matchedToCode } from '@/lib/verdict';

/**
 * 重新运行单个case，覆盖原有结果
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; caseId: string }> }
) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  const { id: runId, caseId } = await params;

  // 判断caseId是UUID格式(对应case_db_id)还是普通文本(对应case_id)
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const isUuid = uuidRegex.test(caseId);

  // 查询run的基本信息
  const run = await queryOne<Record<string, unknown>>(
    `select * from jotl97ayswo1_evaluation_runs where id = $1`,
    [runId]
  );
  if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });

  const runRecord = toRunRecord(run);

  // 查询case的运行记录
  const item = await queryOne<Record<string, unknown>>(
    isUuid
      ? `select i.*, c.dataset_id, c.sample_id as case_id from jotl97ayswo1_evaluation_run_items i
        left join jotl97ayswo1_cases c on c.id = i.case_db_id
        where i.run_id = $1 and i.case_db_id = $2 limit 1`
      : `select i.*, c.dataset_id, c.sample_id as case_id from jotl97ayswo1_evaluation_run_items i
        left join jotl97ayswo1_cases c on c.id = i.case_db_id
        where i.run_id = $1 and i.case_id = $2 limit 1`,
    [runId, caseId]
  );
  if (!item) return NextResponse.json({ error: '该 run 下没有这个 case 的明细' }, { status: 404 });

  // 重新运行这个case
  const result = await runSingleCaseEvaluation({
    model: runRecord.model,
    generatorModel: runRecord.generatorModel || '',
    generatorSystemPrompt: '', // 会从prompt版本自动获取
    generatorFieldVisibility: runRecord.generatorFieldVisibility,
    judgeFieldVisibility: runRecord.judgeFieldVisibility,
    judgeInputMaxChars: runRecord.judgeInputMaxChars,
    useGenerator: runRecord.useGenerator,
    systemPrompt: '', // 会从prompt版本自动获取
    messages: [], // TODO: 需要从case获取
    userPrompt: '',
    originalText: '',
    expectedBehavior: '',
    problemTypes: [],
    severity: null,
    labelComment: null,
    note: '',
    reasoningEffort: runRecord.reasoningEffort,
    retryCount: runRecord.retryCount,
  });

  // 更新运行记录
  const generatorOutput = result.generatorOutput != null ? String(result.generatorOutput) : null;
  const judgeOutput = result.judgeOutput != null ? String(result.judgeOutput) : null;
  const status = ['completed', 'failed', 'parse_failed'].includes(String(result.status)) ? String(result.status) : 'completed';
  const verdictCode = status === 'failed' ? '!' : (result.verdictCode ?? (status === 'parse_failed' ? '!' : matchedToCode(result.matched === true ? true : result.matched === false ? false : null));
  const matched = verdictCode === '1' ? true : verdictCode === '0' ? false : null;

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

  // 重算该run的统计数据
  const updatedRun = await refreshRunCounts(runId);

  const updatedItem = await queryOne<Record<string, unknown>>(
    `select i.* from jotl97ayswo1_evaluation_run_items i where i.id = $1`,
    [item.id]
  );

  return NextResponse.json({
    run: updatedRun,
    item: updatedItem,
    success: true,
  });
}