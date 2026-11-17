import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { runSingleCaseEvaluation, validateGeneratorFieldVisibility, validateJudgeFieldVisibility } from '@/lib/run-utils';
import { isReasoningEffort, type ChatMessage } from '@/lib/model-gateway';
import { normalizeGeneratorFieldVisibility, normalizeJudgeFieldVisibility, normalizeJudgeInputMaxChars, normalizeUseGenerator, type DialogueMessage, type TargetTurn } from '@/lib/prompt-eval-types';
import { guardAdmin } from '@/lib/current-user';

// 单 case 临时重测：只跑模型返回结果，不落库（不产生 evaluation_runs / run_items 记录）。
export async function POST(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  const body = await request.json();
  const datasetId = String(body.datasetId || '');
  const promptId = String(body.promptId || '');
  const caseId = String(body.caseId || '');
  const model = String(body.model || '').trim();
  const generatorModel = String(body.generatorModel || '').trim();
  const retryCount = Math.max(0, Math.min(2, Number(body.retryCount ?? 1)));
  const reasoningEffort = isReasoningEffort(body.reasoningEffort) ? body.reasoningEffort : null;

  if (!datasetId) return NextResponse.json({ error: 'datasetId is required' }, { status: 400 });
  if (!promptId) return NextResponse.json({ error: 'promptId is required' }, { status: 400 });
  if (!caseId) return NextResponse.json({ error: 'caseId is required' }, { status: 400 });
  if (!model) return NextResponse.json({ error: 'model is required：请先选择第二步评测模型' }, { status: 400 });
  // 是否经过生成模型（false = 跳过第一步生成，直接评 case 错误轮次输出；此时生成模型非必填）
  const useGenerator = normalizeUseGenerator(body.useGenerator);
  if (useGenerator && !generatorModel) return NextResponse.json({ error: 'generatorModel is required：请先选择第一步生成模型' }, { status: 400 });

  // 评测 Prompt 内容：钉住版本（promptVersionId）> 单元最新草稿
  const promptVersionId = body.promptVersionId ? String(body.promptVersionId) : null;
  let systemPrompt: string;
  if (promptVersionId) {
    const version = await queryOne<{ system_prompt: string | null }>(
      'select system_prompt from jotl97ayswo1_prompt_versions where id = $1 and prompt_id = $2',
      [promptVersionId, promptId]
    );
    if (!version) return NextResponse.json({ error: `Prompt 版本 not found: ${promptVersionId}` }, { status: 404 });
    systemPrompt = String(version.system_prompt || '');
  } else {
    const prompt = await queryOne<{ draft_system_prompt: string | null }>(
      'select draft_system_prompt from jotl97ayswo1_prompts where id = $1',
      [promptId]
    );
    if (!prompt) return NextResponse.json({ error: 'Prompt not found' }, { status: 404 });
    systemPrompt = String(prompt.draft_system_prompt || '');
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

  const caseRow = await queryOne<{
    messages: unknown;
    target_turn: unknown;
    problem_types: unknown;
    severity: unknown;
    label_comment: unknown;
    expected_behavior: unknown;
    testable: boolean;
  }>(
    `select messages, target_turn, problem_types, severity, label_comment, expected_behavior, testable
     from jotl97ayswo1_cases
     where dataset_id = $1 and sample_id = $2
     order by version_no desc
     limit 1`,
    [datasetId, caseId]
  );
  if (!caseRow) return NextResponse.json({ error: 'Case not found' }, { status: 404 });
  if (caseRow.testable !== true) return NextResponse.json({ error: '该 case 数据不完整，无法测试' }, { status: 400 });

  // 生成模型可见字段开关（不传按默认：只给 messages + user_prompt）
  const generatorFieldVisibility = normalizeGeneratorFieldVisibility(body.generatorFieldVisibility);
  const visibilityError = validateGeneratorFieldVisibility(generatorFieldVisibility);
  if (visibilityError) return NextResponse.json({ error: visibilityError }, { status: 400 });

  // 评测模型（第二步）输入可见字段开关 + 输入长度限制（不传按默认：messages + user_prompt，不限长）
  const judgeFieldVisibility = normalizeJudgeFieldVisibility(body.judgeFieldVisibility);
  const judgeVisibilityError = validateJudgeFieldVisibility(judgeFieldVisibility, useGenerator);
  if (judgeVisibilityError) return NextResponse.json({ error: judgeVisibilityError }, { status: 400 });
  const judgeInputMaxChars = normalizeJudgeInputMaxChars(body.judgeInputMaxChars);

  const messages = (caseRow.messages || []) as DialogueMessage[];
  const targetTurn = (caseRow.target_turn || {}) as TargetTurn;
  const chatMessages: ChatMessage[] = messages.map((m) => ({ role: m.role, content: m.content }));

  const result = await runSingleCaseEvaluation({
    model,
    generatorModel,
    generatorSystemPrompt,
    generatorFieldVisibility,
    judgeFieldVisibility,
    judgeInputMaxChars,
    useGenerator,
    systemPrompt,
    messages: chatMessages,
    userPrompt: targetTurn.user_prompt || '',
    originalText: targetTurn.original_text || '',
    expectedBehavior: caseRow.expected_behavior ? String(caseRow.expected_behavior) : '',
    problemTypes: Array.isArray(caseRow.problem_types) ? (caseRow.problem_types as unknown[]).map(String) : [],
    severity: caseRow.severity ? String(caseRow.severity) : null,
    labelComment: caseRow.label_comment ? String(caseRow.label_comment) : null,
    note: targetTurn.note || '',
    reasoningEffort,
    retryCount,
  });

  return NextResponse.json({
    result: {
      caseId,
      originalText: targetTurn.original_text || null,
      ...result,
    },
  });
}
