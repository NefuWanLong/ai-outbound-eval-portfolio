import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { queryOne, queryRows } from '@/lib/db';
import { startEvaluationRun, toRunRecord, validateGeneratorFieldVisibility } from '@/lib/run-utils';
import { isReasoningEffort } from '@/lib/model-gateway';
import { normalizeGeneratorFieldVisibility } from '@/lib/prompt-eval-types';
import { guardAdmin } from '@/lib/current-user';

type MatrixModelInput = {
  model: string;
};

type PromptInput = {
  promptId: string;
};

export async function POST(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const body = await request.json();
  const datasetId = String(body.datasetId || '');
  const prompts = Array.isArray(body.prompts) ? (body.prompts as PromptInput[]) : [];
  const models = Array.isArray(body.models) ? (body.models as MatrixModelInput[]) : [];

  if (!datasetId) return NextResponse.json({ error: 'datasetId is required' }, { status: 400 });
  if (prompts.length === 0) return NextResponse.json({ error: 'prompts is required' }, { status: 400 });
  if (models.length === 0) return NextResponse.json({ error: 'models is required' }, { status: 400 });

  const normalizedPrompts = prompts
    .map((item) => ({ promptId: String(item.promptId || '') }))
    .filter((item) => item.promptId);
  // 兼容两种入参：["model-a"] 或 [{ model: "model-a" }]
  const normalizedModels: MatrixModelInput[] = models
    .map((item) => ({ model: String((item as unknown as { model?: unknown })?.model ?? item ?? '').trim() }))
    .filter((item) => Boolean(item.model));

  if (normalizedPrompts.length === 0) return NextResponse.json({ error: 'No valid prompts selected' }, { status: 400 });
  if (normalizedModels.length === 0) return NextResponse.json({ error: 'No valid models selected' }, { status: 400 });

  const totalRuns = normalizedPrompts.length * normalizedModels.length;
  if (totalRuns > 24) {
    return NextResponse.json({ error: '一次最多运行 24 个 Prompt × Model 组合，请减少选择数量' }, { status: 400 });
  }

  const concurrency = Math.max(1, Math.min(10, Number(body.concurrency || 3)));
  const retryCount = Math.max(0, Math.min(2, Number(body.retryCount ?? 1)));
  const reasoningEffort = isReasoningEffort(body.reasoningEffort) ? body.reasoningEffort : null;
  const runScope = body.runScope || 'all';
  const caseIds = Array.isArray(body.caseIds) ? body.caseIds.map(String) : undefined;
  const filters = body.filters || undefined;
  const matrixBatchId = crypto.randomUUID();
  const generatorModel = String(body.generatorModel || '').trim();
  if (!generatorModel) return NextResponse.json({ error: 'generatorModel is required：请先选择第一步生成模型' }, { status: 400 });

  // 生成模型可见字段开关（不传按默认：只给 messages + user_prompt）
  const generatorFieldVisibility = normalizeGeneratorFieldVisibility(body.generatorFieldVisibility);
  const visibilityError = validateGeneratorFieldVisibility(generatorFieldVisibility);
  if (visibilityError) return NextResponse.json({ error: visibilityError }, { status: 400 });

  // 第一步生成 Prompt 可选：未选 = zero-shot（不带 system prompt）
  const generatorPromptId = body.generatorPromptId ? String(body.generatorPromptId) : null;
  let generatorSystemPrompt = body.generatorSystemPrompt != null ? String(body.generatorSystemPrompt) : '';
  if (generatorPromptId && !generatorSystemPrompt) {
    const generatorPrompt = await queryOne<Record<string, unknown>>(
      'select draft_system_prompt from jotl97ayswo1_prompts where id = $1',
      [generatorPromptId]
    );
    if (!generatorPrompt) return NextResponse.json({ error: `生成 Prompt not found: ${generatorPromptId}` }, { status: 404 });
    generatorSystemPrompt = String(generatorPrompt.draft_system_prompt || '');
  }

  const runs = [];
  for (const promptInput of normalizedPrompts) {
    const prompt = await queryOne<Record<string, unknown>>(
      `select p.*, g.name as group_name
       from jotl97ayswo1_prompts p
       left join jotl97ayswo1_prompt_groups g on g.id = p.group_id
       where p.id = $1`,
      [promptInput.promptId]
    );
    if (!prompt) {
      return NextResponse.json({ error: `Prompt not found: ${promptInput.promptId}` }, { status: 404 });
    }

    for (const modelInput of normalizedModels) {
      const run = await startEvaluationRun({
        promptId: promptInput.promptId,
        promptVersionId: null,
        matrixBatchId,
        datasetId,
        model: modelInput.model,
        generatorModel,
        generatorPromptId,
        generatorSystemPrompt,
        generatorFieldVisibility,
        systemPrompt: String(prompt.draft_system_prompt || ''),
        runScope,
        caseIds,
        filters,
        concurrency,
        retryCount,
        reasoningEffort,
      });
      runs.push(run);
    }
  }

  const ids = runs.map((run) => run.id);
  const detailRows = ids.length
    ? await queryRows<Record<string, unknown>>(
        `select r.*, p.name as prompt_name, g.name as group_name, d.name as dataset_name, v.version_name
         from jotl97ayswo1_evaluation_runs r
         join jotl97ayswo1_prompts p on p.id = r.prompt_id
         left join jotl97ayswo1_prompt_groups g on g.id = p.group_id
         join jotl97ayswo1_datasets d on d.id = r.dataset_id
         left join jotl97ayswo1_prompt_versions v on v.id = r.prompt_version_id
         where r.id = any($1::uuid[])
         order by r.started_at desc, r.id desc`,
        [ids]
      )
    : [];

  const batchRuns = detailRows.map((row) => ({ ...toRunRecord(row), promptName: row.prompt_name, promptGroupName: row.group_name, datasetName: row.dataset_name, versionName: row.version_name }));

  return NextResponse.json({ matrixBatchId, runs: batchRuns, details: detailRows }, { status: 201 });
}
