import { NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { queryOne, queryRows } from '@/lib/db';
import { startEvaluationRun, toRunRecord, validateGeneratorFieldVisibility, validateJudgeFieldVisibility, type GenerationCache } from '@/lib/run-utils';
import { isReasoningEffort } from '@/lib/model-gateway';
import { normalizeGeneratorFieldVisibility, normalizeJudgeFieldVisibility, normalizeJudgeInputMaxChars, normalizeUseGenerator } from '@/lib/prompt-eval-types';
import { getCurrentMember, guardAdmin } from '@/lib/current-user';

type MatrixModelInput = {
  model: string;
};

type PromptInput = {
  promptId: string;
  /** 钉住的 Prompt 版本（空 = 最新草稿） */
  promptVersionId?: string | null;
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
    .map((item) => ({
      promptId: String(item.promptId || ''),
      promptVersionId: item.promptVersionId ? String(item.promptVersionId) : null,
    }))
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

  // 并发 / 重试次数：并发 1–10（限流器已按网关配额兜底，调高只是让队列更满、
  // 更快吃满配额，不会额外触发 429）；重试 = 失败后再试的次数，1–5
  const concurrency = Math.max(1, Math.min(10, Number(body.concurrency || 5)));
  const retryCount = Math.max(1, Math.min(5, Number(body.retryCount ?? 1)));
  // 发起人（登录名）：guardAdmin 已校验过身份，这里再取一次成员记录用于落库展示
  const member = await getCurrentMember(request);
  const reasoningEffort = isReasoningEffort(body.reasoningEffort) ? body.reasoningEffort : null;
  const runScope = body.runScope || 'all';
  const caseIds = Array.isArray(body.caseIds) ? body.caseIds.map(String) : undefined;
  const filters = body.filters || undefined;
  const matrixBatchId = crypto.randomUUID();
  // 是否经过生成模型（false = 跳过第一步生成，直接评 case 错误轮次输出；此时生成模型非必填）
  const useGenerator = normalizeUseGenerator(body.useGenerator);
  const generatorModel = String(body.generatorModel || '').trim();
  if (useGenerator && !generatorModel) return NextResponse.json({ error: 'generatorModel is required：请先选择第一步生成模型' }, { status: 400 });

  // 生成模型可见字段开关（不传按默认：只给 messages + user_prompt）
  const generatorFieldVisibility = normalizeGeneratorFieldVisibility(body.generatorFieldVisibility);
  const visibilityError = validateGeneratorFieldVisibility(generatorFieldVisibility);
  if (visibilityError) return NextResponse.json({ error: visibilityError }, { status: 400 });

  // 评测模型（第二步）输入可见字段开关 + 输入长度限制（不传按默认：messages + user_prompt，不限长）
  const judgeFieldVisibility = normalizeJudgeFieldVisibility(body.judgeFieldVisibility);
  const judgeVisibilityError = validateJudgeFieldVisibility(judgeFieldVisibility, useGenerator);
  if (judgeVisibilityError) return NextResponse.json({ error: judgeVisibilityError }, { status: 400 });
  const judgeInputMaxChars = normalizeJudgeInputMaxChars(body.judgeInputMaxChars);

  // 第一步生成 Prompt 可选：未选 = zero-shot（不带 system prompt）；钉版本优先用版本内容，缺省回退单元草稿
  const generatorPromptId = body.generatorPromptId ? String(body.generatorPromptId) : null;
  const generatorPromptVersionId = body.generatorPromptVersionId ? String(body.generatorPromptVersionId) : null;
  let generatorSystemPrompt = body.generatorSystemPrompt != null ? String(body.generatorSystemPrompt) : '';
  if (generatorPromptId && !generatorSystemPrompt) {
    if (generatorPromptVersionId) {
      const generatorVersion = await queryOne<Record<string, unknown>>(
        'select id, system_prompt from jotl97ayswo1_prompt_versions where id = $1 and prompt_id = $2',
        [generatorPromptVersionId, generatorPromptId]
      );
      if (!generatorVersion) return NextResponse.json({ error: `生成 Prompt 版本 not found: ${generatorPromptVersionId}` }, { status: 404 });
      generatorSystemPrompt = String(generatorVersion.system_prompt || '');
    } else {
      const generatorPrompt = await queryOne<Record<string, unknown>>(
        'select draft_system_prompt from jotl97ayswo1_prompts where id = $1',
        [generatorPromptId]
      );
      if (!generatorPrompt) return NextResponse.json({ error: `生成 Prompt not found: ${generatorPromptId}` }, { status: 404 });
      generatorSystemPrompt = String(generatorPrompt.draft_system_prompt || '');
    }
  }

  // 同一批次共享生成缓存：同一生成配置 + case 只生成一次，多个评测模型复用同一份回复
  const generationCache: GenerationCache = new Map();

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

    // 解析本次运行的 Prompt 版本：
    // - 钉住版本：用该版本的 system_prompt，并把 prompt_version_id 记到 run 上
    // - 最新（缺省）：直接用 draft_system_prompt，不再沉淀 run_snapshot 缓存版本
    let systemPrompt = String(prompt.draft_system_prompt || '');
    let promptVersionId: string | null = null;
    if (promptInput.promptVersionId) {
      const version = await queryOne<Record<string, unknown>>(
        'select id, system_prompt from jotl97ayswo1_prompt_versions where id = $1 and prompt_id = $2',
        [promptInput.promptVersionId, promptInput.promptId]
      );
      if (!version) {
        return NextResponse.json({ error: `Prompt 版本 not found: ${promptInput.promptVersionId}` }, { status: 404 });
      }
      systemPrompt = String(version.system_prompt || '');
      promptVersionId = String(version.id);
    }

    for (const modelInput of normalizedModels) {
      const run = await startEvaluationRun({
        promptId: promptInput.promptId,
        promptVersionId,
        matrixBatchId,
        datasetId,
        model: modelInput.model,
        generatorModel,
        generatorPromptId,
        generatorPromptVersionId,
        generatorSystemPrompt,
        generatorFieldVisibility,
        judgeFieldVisibility,
        judgeInputMaxChars,
        useGenerator,
        systemPrompt,
        createdBy: member?.userId || null,
        runScope,
        caseIds,
        filters,
        concurrency,
        retryCount,
        reasoningEffort,
        generationCache,
      });
      runs.push(run);
    }
  }

  const ids = runs.map((run) => run.id);
  const detailRows = ids.length
    ? await queryRows<Record<string, unknown>>(
        `select r.*, p.name as prompt_name, g.name as group_name, d.name as dataset_name, v.version_name, gv.version_name as generator_version_name
         from jotl97ayswo1_evaluation_runs r
         join jotl97ayswo1_prompts p on p.id = r.prompt_id
         left join jotl97ayswo1_prompt_groups g on g.id = p.group_id
         join jotl97ayswo1_datasets d on d.id = r.dataset_id
         left join jotl97ayswo1_prompt_versions v on v.id = r.prompt_version_id
         left join jotl97ayswo1_prompt_versions gv on gv.id = r.generator_prompt_version_id
         where r.id = any($1::uuid[])
         order by r.started_at desc, r.id desc`,
        [ids]
      )
    : [];

  const batchRuns = detailRows.map((row) => ({ ...toRunRecord(row), promptName: row.prompt_name, promptGroupName: row.group_name, datasetName: row.dataset_name, versionName: row.version_name, generatorPromptVersionName: row.generator_version_name }));

  return NextResponse.json({ matrixBatchId, runs: batchRuns, details: detailRows }, { status: 201 });
}
