import { NextResponse } from 'next/server';
import { queryOne, queryRows } from '@/lib/db';
import { executeEvaluationRun, summarizeRunItems, toRunRecord, validateGeneratorFieldVisibility, validateJudgeFieldVisibility } from '@/lib/run-utils';
import { getCurrentMember, guardAdmin, guardMember } from '@/lib/current-user';
import { isReasoningEffort } from '@/lib/model-gateway';
import { normalizeGeneratorFieldVisibility, normalizeJudgeFieldVisibility, normalizeJudgeInputMaxChars, normalizeUseGenerator } from '@/lib/prompt-eval-types';
import { isLocalMockMode, mockCases, mockDatasets, mockModels, mockPrompts } from '@/lib/mock-data';

export async function GET(request: Request) {
  const denied = await guardMember(request);
  if (denied) return denied;

  if (isLocalMockMode()) {
    return NextResponse.json({ runs: [{ id: 'mock-run-0274-a', datasetId: mockDatasets[0].id, datasetName: mockDatasets[0].name, promptId: mockPrompts[0].id, promptName: mockPrompts[0].name, versionName: 'v18', model: mockModels[1].id, status: 'completed', actualRunCases: mockCases().length, matchedCases: 287, mismatchedCases: 23, undecidedCases: 3, parseFailedCases: 1, apiFailedCases: 1, skippedCases: 0, accuracy: 0.912, batchKey: 'mock-batch-0274', batchRunCount: 2, batchPromptCount: 2, batchModelCount: 1 }] });
  }

  const { searchParams } = new URL(request.url);
  const datasetId = searchParams.get('datasetId');
  const params: string[] = [];
  const where = datasetId ? 'where r.dataset_id = $1' : '';
  if (datasetId) params.push(datasetId);

  const rows = await queryRows<Record<string, unknown>>(
    `with run_rows as (
       select r.*, coalesce(r.matrix_batch_id, r.id) as batch_key
       from jotl97ayswo1_evaluation_runs r
       ${where}
     ), batch_summary as (
       select batch_key,
              count(*)::int as batch_run_count,
              count(distinct prompt_id)::int as batch_prompt_count,
              count(distinct model)::int as batch_model_count,
              sum(actual_run_cases)::int as batch_actual_cases,
              sum(matched_cases)::int as batch_matched_cases,
              min(started_at) as batch_started_at,
              max(finished_at) as batch_finished_at
       from run_rows
       group by batch_key
     )
     select r.*, p.name as prompt_name, g.name as group_name, d.name as dataset_name, v.version_name, gv.version_name as generator_version_name,
            s.batch_key, s.batch_run_count, s.batch_prompt_count, s.batch_model_count,
            s.batch_actual_cases, s.batch_matched_cases, s.batch_started_at, s.batch_finished_at
     from run_rows r
     join batch_summary s on s.batch_key = r.batch_key
     join jotl97ayswo1_prompts p on p.id = r.prompt_id
     left join jotl97ayswo1_prompt_groups g on g.id = p.group_id
     join jotl97ayswo1_datasets d on d.id = r.dataset_id
     left join jotl97ayswo1_prompt_versions v on v.id = r.prompt_version_id
     left join jotl97ayswo1_prompt_versions gv on gv.id = r.generator_prompt_version_id
     order by r.started_at desc, r.id desc limit 80`,
    params
  );

  // 判定计数不用 runs 表的存量列（运行当时用旧版解析器写死），
  // 统一从明细按当前解析口径重算，与运行详情 / 结果汇总 / 矩阵三处保持一致
  const runIds = rows.map((row) => String(row.id));
  const items = runIds.length
    ? await queryRows<Record<string, unknown>>(
        `select i.run_id, i.status, i.matched, i.judge_verdict, i.judge_output,
                i.generator_output, i.raw_model_output, i.error_message,
                r.use_generator,
                c.target_turn ->> 'original_text' as original_text
         from jotl97ayswo1_evaluation_run_items i
         join jotl97ayswo1_evaluation_runs r on r.id = i.run_id
         left join jotl97ayswo1_cases c on c.id = i.case_db_id
         where i.run_id = any($1::uuid[])`,
        [runIds]
      )
    : [];
  const itemsByRun = new Map<string, Record<string, unknown>[]>();
  for (const item of items) {
    const key = String(item.run_id);
    const bucket = itemsByRun.get(key);
    if (bucket) bucket.push(item);
    else itemsByRun.set(key, [item]);
  }
  const statsByRun = new Map(runIds.map((id) => [id, summarizeRunItems(itemsByRun.get(id) || [])]));

  // 批次汇总（同一 batchKey 各 run 重算后相加）
  const batchStats = new Map<string, { matched: number; mismatched: number; actual: number; unscorable: number; runFailed: number }>();
  for (const row of rows) {
    const key = String(row.batch_key);
    const stats = statsByRun.get(String(row.id));
    if (!stats) continue;
    const agg = batchStats.get(key) || { matched: 0, mismatched: 0, actual: 0, unscorable: 0, runFailed: 0 };
    agg.matched += stats.matchedCases;
    agg.mismatched += stats.mismatchedCases;
    agg.actual += stats.actualCases;
    agg.unscorable += stats.unscorableCases;
    agg.runFailed += stats.runFailedCases;
    batchStats.set(key, agg);
  }

  return NextResponse.json({
    runs: rows.map((row) => {
      const stats = statsByRun.get(String(row.id));
      const batch = batchStats.get(String(row.batch_key));
      return {
        ...toRunRecord(row),
        // 用重算结果覆盖存量计数（解析器升级后历史 run 的数字可能已变化）
        ...(stats
          ? {
              matchedCases: stats.matchedCases,
              mismatchedCases: stats.mismatchedCases,
              undecidedCases: stats.undecidedCases,
              unscorableCases: stats.unscorableCases,
              judgeUnscorableCases: stats.judgeUnscorableCases,
              noEvalTargetCases: stats.noEvalTargetCases,
              runFailedCases: stats.runFailedCases,
              generatorApiFailedCases: stats.generatorApiFailedCases,
              judgeApiFailedCases: stats.judgeApiFailedCases,
              judgeEmptyOutputCases: stats.judgeEmptyOutputCases,
              parseFailedCases: stats.parseFailedCases,
              // 兼容字段：语义 = 生成 / 评测模型调用失败之和（`!` 的子集）
              apiFailedCases: stats.apiFailedCases,
              actualRunCases: stats.actualCases,
              accuracy: stats.accuracy,
            }
          : {}),
        promptName: row.prompt_name,
        promptGroupName: row.group_name,
        datasetName: row.dataset_name,
        versionName: row.version_name,
        generatorPromptVersionName: row.generator_version_name,
        batchKey: row.batch_key,
        batchRunCount: row.batch_run_count,
        batchPromptCount: row.batch_prompt_count,
        batchModelCount: row.batch_model_count,
        batchActualCases: batch ? batch.actual : row.batch_actual_cases,
        batchMatchedCases: batch ? batch.matched : row.batch_matched_cases,
        batchUnscorableCases: batch ? batch.unscorable : 0,
        batchRunFailedCases: batch ? batch.runFailed : 0,
        batchStartedAt: row.batch_started_at,
        batchFinishedAt: row.batch_finished_at,
      };
    }),
  });
}

export async function POST(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  // 发起人（登录名）：用于结果汇总展示「运行人」
  const member = await getCurrentMember(request);
  const body = await request.json();
  if (!body.promptId || !body.datasetId) return NextResponse.json({ error: 'promptId and datasetId are required' }, { status: 400 });
  if (!String(body.model || '').trim()) return NextResponse.json({ error: 'model is required：请先选择第二步评测模型' }, { status: 400 });
  // 是否经过生成模型（false = 跳过第一步生成，直接评 case 错误轮次输出；此时生成模型非必填）
  const useGenerator = normalizeUseGenerator(body.useGenerator);
  if (useGenerator && !String(body.generatorModel || '').trim()) return NextResponse.json({ error: 'generatorModel is required：请先选择第一步生成模型' }, { status: 400 });

  // 评测 Prompt 内容：显式 systemPrompt > 钉住版本（promptVersionId）> 单元最新草稿
  const promptVersionId = body.promptVersionId ? String(body.promptVersionId) : null;
  let systemPrompt = body.systemPrompt != null ? String(body.systemPrompt) : '';
  if (!systemPrompt.trim()) {
    if (promptVersionId) {
      const version = await queryOne<{ system_prompt: string | null }>(
        'select system_prompt from jotl97ayswo1_prompt_versions where id = $1 and prompt_id = $2',
        [promptVersionId, String(body.promptId)]
      );
      if (!version) return NextResponse.json({ error: `Prompt 版本 not found: ${promptVersionId}` }, { status: 404 });
      systemPrompt = String(version.system_prompt || '');
    } else {
      const prompt = await queryOne<{ draft_system_prompt: string | null }>(
        'select draft_system_prompt from jotl97ayswo1_prompts where id = $1',
        [String(body.promptId)]
      );
      if (!prompt) return NextResponse.json({ error: 'Prompt not found' }, { status: 404 });
      systemPrompt = String(prompt.draft_system_prompt || '');
    }
  }

  // 第一步生成 Prompt 可选：未选 = zero-shot（不带 system prompt）；钉版本优先用版本内容，缺省回退单元草稿
  const generatorPromptId = body.generatorPromptId ? String(body.generatorPromptId) : null;
  const generatorPromptVersionId = body.generatorPromptVersionId ? String(body.generatorPromptVersionId) : null;
  let generatorSystemPrompt = body.generatorSystemPrompt != null ? String(body.generatorSystemPrompt) : '';
  if (generatorPromptId && !generatorSystemPrompt) {
    if (generatorPromptVersionId) {
      const generatorVersion = await queryOne<{ system_prompt: string | null }>(
        'select system_prompt from jotl97ayswo1_prompt_versions where id = $1 and prompt_id = $2',
        [generatorPromptVersionId, generatorPromptId]
      );
      if (!generatorVersion) return NextResponse.json({ error: '生成 Prompt 版本 not found' }, { status: 404 });
      generatorSystemPrompt = String(generatorVersion.system_prompt || '');
    } else {
      const generatorPrompt = await queryOne<{ draft_system_prompt: string | null }>(
        'select draft_system_prompt from jotl97ayswo1_prompts where id = $1',
        [generatorPromptId]
      );
      if (!generatorPrompt) return NextResponse.json({ error: '生成 Prompt not found' }, { status: 404 });
      generatorSystemPrompt = String(generatorPrompt.draft_system_prompt || '');
    }
  }

  // 生成模型可见字段开关（不传按默认：只给 messages + user_prompt）
  const generatorFieldVisibility = normalizeGeneratorFieldVisibility(body.generatorFieldVisibility);
  const visibilityError = validateGeneratorFieldVisibility(generatorFieldVisibility);
  if (visibilityError) return NextResponse.json({ error: visibilityError }, { status: 400 });

  // 评测模型（第二步）输入可见字段开关 + 输入长度限制（不传按默认：messages + user_prompt，不限长）
  const judgeFieldVisibility = normalizeJudgeFieldVisibility(body.judgeFieldVisibility);
  const judgeVisibilityError = validateJudgeFieldVisibility(judgeFieldVisibility, useGenerator);
  if (judgeVisibilityError) return NextResponse.json({ error: judgeVisibilityError }, { status: 400 });
  const judgeInputMaxChars = normalizeJudgeInputMaxChars(body.judgeInputMaxChars);

  const run = await executeEvaluationRun({
    promptId: String(body.promptId),
    promptVersionId,
    datasetId: String(body.datasetId),
    model: String(body.model || ''),
    generatorModel: String(body.generatorModel || ''),
    generatorPromptId,
    generatorPromptVersionId,
    generatorSystemPrompt,
    generatorFieldVisibility,
    judgeFieldVisibility,
    judgeInputMaxChars,
    useGenerator,
    systemPrompt,
    createdBy: member?.userId || null,
    runScope: body.runScope || 'single',
    caseIds: Array.isArray(body.caseIds) ? body.caseIds.map(String) : undefined,
    filters: body.filters || undefined,
    // 并发 / 重试次数：并发 1–10（限流器已按网关配额兜底，调高只会让队列更满、
    // 更快吃满配额，不会额外触发 429）；重试 1–5
    concurrency: Math.max(1, Math.min(10, Number(body.concurrency || 5))),
    retryCount: Math.max(1, Math.min(5, Number(body.retryCount ?? 1))),
    reasoningEffort: isReasoningEffort(body.reasoningEffort) ? body.reasoningEffort : null,
  });
  return NextResponse.json({ run }, { status: 201 });
}
