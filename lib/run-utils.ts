import crypto from 'node:crypto';
import type { GenerationSnapshot, GenerationObserver } from './generation-snapshot';

function snapshotRecorder(snapshot: GenerationSnapshot, persist?: (value: GenerationSnapshot) => Promise<void>): GenerationObserver {
  return async (attempt) => {
    const index = snapshot.attempts.findIndex((a) => a.id === attempt.id);
    if (index < 0) snapshot.attempts.push(attempt);
    else snapshot.attempts[index] = attempt;
    await persist?.(snapshot);
  };
}

async function persistGenerationSnapshot(runId: string, caseId: string, snapshot: GenerationSnapshot) {
  await query(`update jotl97ayswo1_evaluation_run_items set generation_snapshot = $3::jsonb, generator_output = null, raw_model_output = null, predicted_label = null, generator_matched = null where run_id = $1 and case_db_id = $2`,
    [runId, caseId, JSON.stringify(snapshot)]);
}
import { queryOne, queryRows, query } from './db';
import { runEvaluation, isRetryableModelError, ModelApiError, RunCancelledDuringQueueError, type ChatMessage, type ReasoningEffort, type EvaluateResponse } from './model-gateway';
import { coerceVerdictCode, codeToMatched, matchedToCode, isVerdictCode, type RunFailedReason, type UnscorableReason, type VerdictCode } from './verdict';
import { isRunCancelRequested, requestRunCancel, clearRunCancel } from './run-cancel';
import {
  normalizeGeneratorFieldVisibility,
  normalizeJudgeFieldVisibility,
  normalizeJudgeInputMaxChars,
  normalizeUseGenerator,
  DEFAULT_JUDGE_FIELD_VISIBILITY,
  DEFAULT_USE_GENERATOR,
  type EvaluationRunRecord,
  type EvaluationRunItemRecord,
  type GeneratorFieldVisibility,
  type JudgeFieldVisibility,
  type RunScope,
  type DialogueMessage,
  type TargetTurn,
} from './prompt-eval-types';

export function hashPrompt(systemPrompt: string) {
  return crypto.createHash('sha256').update(systemPrompt).digest('hex');
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 指数退避 + 抖动 + 尊重 Retry-After 的重试。
 *
 * 之前的实现「失败后立刻重试」：并发 N 的矩阵运行一旦撞上网关 429，
 * 所有 worker 在同一秒内反复重试，反而把限流窗口打得更满——库里 167 条
 * 429 失败全部集中在 2 个自然秒内。这里补上退避，并在遇到不可重试的
 * 错误（400/401/403/404）时直接放弃，不再空转。
 *
 * 退避节奏：base 800ms * 2^(attempt-1)，上限 8s，再叠加 0~30% 随机抖动，
 * 让同一批并发 worker 错峰重试；若响应带 Retry-After 则优先按它等。
 */
export async function runWithRetry<T>(task: () => Promise<T>, retryCount: number, onRetry?: (attempt: number) => Promise<void>) {
  let attempts = 0;
  let lastError: unknown;
  while (attempts <= retryCount) {
    try {
      return { ok: true as const, value: await task(), attempts };
    } catch (error) {
      lastError = error;
      attempts += 1;
      // 不可重试的错误（参数/鉴权问题）直接放弃，避免无意义重试
      if (!isRetryableModelError(error)) break;
      if (attempts > retryCount) break;
      if (onRetry) await onRetry(attempts);
      await sleep(retryDelayMs(error, attempts));
    }
  }
  return { ok: false as const, error: lastError, attempts: Math.max(0, attempts - 1) };
}

const RETRY_BASE_DELAY_MS = 800;
const RETRY_MAX_DELAY_MS = 8_000;

function retryDelayMs(error: unknown, attempt: number): number {
  // 服务端明确给了 Retry-After：按它等（不超过上限，避免长时间挂死）
  if (error instanceof ModelApiError && error.retryAfterMs != null) {
    return Math.min(RETRY_MAX_DELAY_MS, Math.max(0, error.retryAfterMs));
  }
  const exponential = Math.min(RETRY_MAX_DELAY_MS, RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
  // 0~30% 抖动，错开并发 worker 的重试时间
  return Math.round(exponential * (1 + Math.random() * 0.3));
}

export async function mapWithConcurrency<T, R>(items: T[], concurrency: number, worker: (item: T, index: number) => Promise<R>) {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;
  const workerCount = Math.max(1, Math.min(concurrency, items.length || 1));

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const currentIndex = nextIndex;
        nextIndex += 1;
        results[currentIndex] = await worker(items[currentIndex], currentIndex);
      }
    })
  );

  return results;
}

export function summarizeSkipped(cases: Array<{ status: string; testable: boolean }>) {
  const summary: Record<string, number> = {};
  for (const item of cases) {
    if (item.testable) continue;
    summary[item.status] = (summary[item.status] || 0) + 1;
  }
  return summary;
}

/** 「未参与」统计里给空生成输入的 case 用的展示 key */
export const EMPTY_GENERATOR_INPUT_SKIP_KEY = '无生成输入（开场白 case）';

/**
 * 判断某个 case 在给定可见性下，第一步生成模型会不会收到空输入。
 *
 * 开场白 case（messages=[] 且 user_prompt 空）生成模型无从作答，模型 API 必然 400。
 * 这类 case 在「发起运行」时就该判定为「未参与」，而不是先发一次注定失败的请求、
 * 再在结果里记成「API 失败」——那会让每轮运行都凭空多出一批红色失败。
 * 用「直接评测」（useGenerator=false）时不受影响，因为评判对象是 case 原始输出。
 */
export function isEmptyGeneratorInput(
  item: Record<string, unknown>,
  visibility: GeneratorFieldVisibility
): boolean {
  const targetTurn = (item.target_turn || {}) as TargetTurn;
  const messages = (item.messages || []) as DialogueMessage[];
  const generatorMessages = buildGeneratorMessages(
    {
      messages,
      userPrompt: targetTurn.user_prompt || '',
      originalText: targetTurn.original_text || '',
      expectedBehavior: item.expected_behavior ? String(item.expected_behavior) : '',
      problemTypes: Array.isArray(item.problem_types) ? (item.problem_types as unknown[]).map(String) : [],
      severity: item.severity ? String(item.severity) : null,
      labelComment: item.label_comment ? String(item.label_comment) : null,
      note: targetTurn.note || '',
    },
    visibility
  );
  return generatorMessages.length === 0;
}

function toRunRecord(row: Record<string, unknown>): EvaluationRunRecord {
  return {
    id: String(row.id),
    name: row.name ? String(row.name) : null,
    promptId: String(row.prompt_id),
    promptVersionId: row.prompt_version_id ? String(row.prompt_version_id) : null,
    matrixBatchId: row.matrix_batch_id ? String(row.matrix_batch_id) : null,
    datasetId: String(row.dataset_id),
    model: String(row.model),
    generatorModel: row.generator_model ? String(row.generator_model) : null,
    generatorPromptId: row.generator_prompt_id ? String(row.generator_prompt_id) : null,
    generatorPromptVersionId: row.generator_prompt_version_id ? String(row.generator_prompt_version_id) : null,
    generatorFieldVisibility: normalizeGeneratorFieldVisibility(row.generator_field_visibility),
    judgeFieldVisibility: normalizeJudgeFieldVisibility(row.judge_field_visibility),
    judgeInputMaxChars: normalizeJudgeInputMaxChars(row.judge_input_max_chars),
    useGenerator: normalizeUseGenerator(row.use_generator),
    /** 发起人登录名（历史 run 为空） */
    createdBy: row.created_by ? String(row.created_by) : null,
    runScope: row.run_scope as RunScope,
    concurrency: Number(row.concurrency),
    retryCount: Number(row.retry_count),
    reasoningEffort: (row.reasoning_effort as ReasoningEffort | null) ?? null,
    status: row.status as EvaluationRunRecord['status'],
    totalCases: Number(row.total_cases),
    testableCases: Number(row.testable_cases),
    actualRunCases: Number(row.actual_run_cases),
    matchedCases: Number(row.matched_cases),
    mismatchedCases: Number(row.mismatched_cases),
    undecidedCases: Number(row.undecided_cases || 0),
    parseFailedCases: Number(row.parse_failed_cases),
    apiFailedCases: Number(row.api_failed_cases),
    skippedCases: Number(row.skipped_cases),
    accuracy: row.accuracy === null ? null : Number(row.accuracy),
    manualMatchedCases: Number(row.manual_matched_cases || 0),
    manualMismatchedCases: Number(row.manual_mismatched_cases || 0),
    manualAccuracy: row.manual_accuracy === null || row.manual_accuracy === undefined ? null : Number(row.manual_accuracy),
    skippedSummary: (row.skipped_summary as Record<string, number>) || {},
    startedAt: String(row.started_at),
    finishedAt: row.finished_at ? String(row.finished_at) : null,
  };
}

// ── 矩阵批次内共享生成结果 ──
// 一个矩阵批次（同一生成模型 × 多个评测模型）里，同一个 case 的回复只需要生成一次，
// 所有评测模型都评同一份回复，避免「每个评测模型各生成一次」导致回复不一致、评测不可比。
// 缓存作用域是单次矩阵请求（在 matrix route 里 new 一个 Map 传入），不会跨请求污染。

export type GenerationValue = {
  output: string;
  latencyMs: number;
  attempts: number;
  snapshot?: GenerationSnapshot;
};

export type GenerationResult =
  | { ok: true; value: GenerationValue }
  | { ok: false; error: unknown; attempts: number };

export type GenerationCache = Map<string, Promise<GenerationResult>>;

/** 生成缓存 key：生成配置（模型 / system prompt / 可见字段 / reasoning） + case 数据库 id */
function generationCacheKey(input: RunInput, item: Record<string, unknown>, messages: ChatMessage[], systemPrompt: string): string {
  const config = JSON.stringify({
    model: input.generatorModel,
    systemPrompt,
    messages: messages.filter((m) => m.role !== 'system'),
    visibility: normalizeGeneratorFieldVisibility(input.generatorFieldVisibility),
    reasoningEffort: input.reasoningEffort || null,
  });
  return `${crypto.createHash('sha256').update(config).digest('hex')}:${String(item.id)}`;
}

/**
 * 从共享缓存取生成结果；没有则发起一次生成（含完整重试循环）并缓存 Promise。
 * - 进行中的 Promise 直接复用（并发去重）
 * - 成功后结果留在缓存，后续 run 直接复用同一份输出
 * - 失败（含重试后仍失败）删除条目，避免一次失败污染整个批次；其他 run 可各自重试
 */
async function getSharedGeneration(
  cache: GenerationCache,
  key: string,
  run: () => Promise<EvaluateResponse>,
  retryCount: number,
  snapshot?: GenerationSnapshot
): Promise<GenerationResult> {
  const existing = cache.get(key);
  if (existing) return existing;

  const promise = (async (): Promise<GenerationResult> => {
    const result = await runWithRetry(run, retryCount);
    if (!result.ok) return { ok: false, error: result.error, attempts: result.attempts };
    return {
      ok: true,
      value: {
        output: result.value.rawModelOutput || '',
        latencyMs: result.value.latencyMs || 0,
        attempts: result.attempts,
        snapshot,
      },
    };
  })();
  cache.set(key, promise);

  // 失败不缓存：删除条目，其他 run 的后续尝试可以重新发起生成
  promise.then((result) => {
    if (!result.ok && cache.get(key) === promise) cache.delete(key);
  });

  return promise;
}

type RunInput = {
  promptId: string;
  promptVersionId?: string | null;
  matrixBatchId?: string | null;
  datasetId: string;
  /** 第二步评测模型（judge，配 Prompt 评第一步输出） */
  model: string;
  /** 第一步生成模型（跑 case 生成 assistant 回复） */
  generatorModel: string;
  /** 第一步生成模型 Prompt（可空：空 = zero-shot 不带 system prompt） */
  generatorPromptId?: string | null;
  /** 第一步生成模型使用的 Prompt 版本（钉版；空 = 用单元最新草稿） */
  generatorPromptVersionId?: string | null;
  /** 第一步生成模型 system prompt（与 generatorPromptId 对应；空 = zero-shot） */
  generatorSystemPrompt?: string | null;
  /** 生成模型可见字段开关（不传按默认：只给 messages + user_prompt） */
  generatorFieldVisibility?: GeneratorFieldVisibility | null;
  /** 评测模型输入可见字段开关（不传按默认：只给 messages + user_prompt 作参考，模型输出恒可见） */
  judgeFieldVisibility?: JudgeFieldVisibility | null;
  /** 评测模型输入长度上限（字符；不传/0 = 不限制） */
  judgeInputMaxChars?: number | null;
  /** 是否经过生成模型（false = 跳过第一步生成，直接评 case 错误轮次输出；不传默认 true） */
  useGenerator?: boolean | null;
  /** 第二步评测模型的 system prompt */
  systemPrompt: string;
  /** 发起人登录名（members.user_id）；仅用于记录展示，不影响评测逻辑 */
  createdBy?: string | null;
  runScope: RunScope;
  caseIds?: string[];
  filters?: { status?: string; severity?: string; search?: string; problemType?: string };
  concurrency: number;
  retryCount: number;
  reasoningEffort?: ReasoningEffort | null;
  /** 矩阵批次共享生成缓存：同一生成配置 + case 只生成一次，多个评测模型复用同一份回复 */
  generationCache?: GenerationCache | null;
};

// ── 两步评测：第一步生成 + 第二步评审 ──
// 评审 Prompt 模板见 lib/prompt-templates.ts（JUDGE_PROMPT_TEMPLATE，与迁移种子一致）。

import { renderCaseTemplate } from './case-template';
import { loadHistory, renderHistory } from './failure-history';

export function composeGenerator(template: string | null | undefined, content: GeneratorCaseContent, visibility: GeneratorFieldVisibility, history = '') {
  const raw = visibility.userPrompt ? String(content.userPrompt || '').trim() : '';
  const rendered = renderCaseTemplate(template || '', raw);
  const messages = buildGeneratorMessages(content, visibility);
  const context = rendered.embedded ? buildGeneratorMessages({...content, userPrompt:''}, visibility) : messages;
  const base = resolveGeneratorSystemPrompt({generatorSystemPrompt: rendered.system}, context);
  const warnings = rendered.missing.length && template?.includes('【本通电话的实际情况】')
    ? [`本通电话缺少参数：${rendered.missing.join('、')}。已保留占位符，请检查该 Case 的 user_prompt 是否包含同名字段，例如“家长称呼：李女士”。`]
    : rendered.missing.map(key => `未找到参数 ${key}，保留原占位符`);
  if (!raw) warnings.push(visibility.userPrompt ? '该 Case 的 user_prompt 为空' : 'user_prompt 已隐藏，不注入参数');
  if (!messages.length) warnings.push(EMPTY_GENERATOR_INPUT_ERROR);
  return {messages, system:[base,history].filter(Boolean).join('\n\n'), warnings};
}

/** 合并系统 Prompt 与可见的任务背景/参考信息；两者均为空时不带 system 消息。 */
export function resolveGeneratorSystemPrompt(input: Pick<RunInput, 'generatorSystemPrompt'>, messages: ChatMessage[] = []): string {
  return [String(input.generatorSystemPrompt || '').trim(), ...messages.filter((m) => m.role === 'system').map((m) => m.content)]
    .filter(Boolean).join('\n\n');
}

/**
 * 开场白 case（messages=[] 且 user_prompt 空，assistant 先开口）没有可生成的输入，
 * 模型 API 收到空 messages 数组会直接 400（list index out of range）。快速失败并给出可读原因，
 * 省掉无意义的重试调用。用户可改用「直接评测」（评 case 错误轮次输出）或给 target_turn 补 user_prompt。
 */
export const EMPTY_GENERATOR_INPUT_ERROR =
  '第一步生成失败: 生成模型输入为空（该 case 无 messages 历史、无 user_prompt，生成模型无从作答；可改用「直接评测」或给 target_turn 补 user_prompt）';

/** 生成模型可见性过滤前的 case 全量内容 */
export interface GeneratorCaseContent {
  messages: DialogueMessage[];
  userPrompt: string;
  /** 当前错的输出 target_turn.original_text（敏感，默认隐藏） */
  originalText?: string;
  /** 期望输出 expected_behavior（敏感，默认隐藏） */
  expectedBehavior?: string;
  /** 问题类型 label.problem_types（敏感，默认隐藏） */
  problemTypes?: string[];
  /** 严重程度 label.severity（敏感，默认隐藏） */
  severity?: string | null;
  /** 标注备注 label.comment（敏感，默认隐藏） */
  labelComment?: string | null;
  /** 目标轮备注 target_turn.note（敏感，默认隐藏） */
  note?: string | null;
}

/** 校验可见性开关：messages / userPrompt 至少开一个，否则生成模型没有可回答的输入 */
export function validateGeneratorFieldVisibility(visibility: GeneratorFieldVisibility): string | null {
  if (!visibility.messages && !visibility.userPrompt) {
    return '生成模型可见内容配置无效：「历史对话」「用户输入」至少开启一个';
  }
  return null;
}

/**
 * 第一步输入：严格按可见性开关从 case 各模块构造生成模型输入。
 * - messages：保留原历史角色与顺序，不追加或虚构家长话。
 * - userPrompt：可见时作为 system 中的任务背景与要求，不作为用户消息。
 * - originalText / expectedBehavior / problemTypes / severity / labelComment / note：
 *   默认隐藏（防泄漏）；打开开关才以「case 参考信息」块放入 system。
 * 返回的 system 块由 resolveGeneratorSystemPrompt 合并，调用网关时过滤，避免重复。
 */
export function buildGeneratorMessages(content: GeneratorCaseContent, visibility: GeneratorFieldVisibility): ChatMessage[] {
  const chat: ChatMessage[] = [];
  if (visibility.messages) {
    for (const m of content.messages) chat.push({ role: m.role, content: m.content });
  }

  const systemParts: string[] = [];
  const prompt = String(content.userPrompt || '').trim();
  if (visibility.userPrompt && prompt) systemParts.push(`【任务背景与要求】\n${prompt}`);

  const refs: string[] = [];
  const text = (value: string | null | undefined) => String(value || '').trim();
  if (visibility.originalText && text(content.originalText)) refs.push(`【当前错的输出】\n${text(content.originalText)}`);
  if (visibility.expectedBehavior && text(content.expectedBehavior)) refs.push(`【期望输出】\n${text(content.expectedBehavior)}`);
  if (visibility.problemTypes && content.problemTypes && content.problemTypes.length > 0) refs.push(`【问题类型】\n${content.problemTypes.join('、')}`);
  if (visibility.severity && text(content.severity)) refs.push(`【严重程度】\n${text(content.severity)}`);
  if (visibility.labelComment && text(content.labelComment)) refs.push(`【标注备注】\n${text(content.labelComment)}`);
  if (visibility.note && text(content.note)) refs.push(`【轮次备注】\n${text(content.note)}`);
  if (refs.length > 0) {
    systemParts.push(`（以下 case 参考信息，仅按可见性开关提供）\n${refs.join('\n')}`);
  }

  if (systemParts.length > 0) chat.unshift({ role: 'system', content: systemParts.join('\n\n') });
  return chat;
}

/**
 * 校验评测模型可见性开关：评测模型的必选材料是「生成模型输出」（唯一评判对象）
 * 和「生成模型输入」（评审判据，经过生成模型时必须带上，否则评审看不到输出是在什么输入下产生的）。
 * 「历史对话」「用户输入」等其余模块均为可选参考，不再强制——评测模型没有它们也能直接评输出。
 */
export function validateJudgeFieldVisibility(visibility: JudgeFieldVisibility, useGenerator: boolean = DEFAULT_USE_GENERATOR): string | null {
  if (!visibility.generatorOutput) {
    return '评测模型可见内容配置无效：「生成模型输出」是唯一评判对象（直接评测时取 case 错误轮次输出），必须开启';
  }
  if (useGenerator && !visibility.generatorInput) {
    return '评测模型可见内容配置无效：「生成模型输入」是必选评审判据，经过生成模型时必须开启';
  }
  return null;
}

/** judge 输入的完整 case 内容（按可见性开关取用；generatorOutput = 评判对象恒可见） */
export interface JudgeCaseContent {
  messages: DialogueMessage[];
  userPrompt: string;
  /** 评判对象内容：经过生成模型 = 第一步输出；否则传 case 错误轮次输出 original_text */
  generatorOutput: string;
  originalText?: string;
  expectedBehavior?: string;
  problemTypes?: string[];
  severity?: string | null;
  labelComment?: string | null;
  note?: string | null;
  /** 第一步生成模型收到的完整输入（generatorInput 开关打开时展示） */
  generatorInputMessages?: ChatMessage[] | null;
  /** 是否经过生成模型（false = 评判对象为 case 错误轮次输出） */
  useGenerator?: boolean;
}

/**
 * 第二步输入：输入（仅供参考）+ 待评输出（唯一评判对象）。
 * 输入仅作为参考写进 prompt，评审只针对输出结果。
 * - 严格按 JudgeFieldVisibility 取用各模块（评判对象恒可见、不进开关）
 * - generatorInputMessages：开启「生成模型输入」时把第一步收到的输入整体放进参考区
 * - useGenerator=false：评判对象区标题切换为「待评输出（取自 case 错误轮次输出）」
 * - judgeInputMaxChars（字符）＝ 输入总长度上限：超限时先截「输入参考区」保「评判对象区」完整
 */
export function buildJudgeInput(
  input: JudgeCaseContent,
  visibility: JudgeFieldVisibility = DEFAULT_JUDGE_FIELD_VISIBILITY,
  maxChars?: number | null
): string {
  const text = (value: string | null | undefined) => String(value || '').trim();
  const useGenerator = input.useGenerator !== false;
  const refLines: string[] = [];
  if (visibility.messages) {
    if (input.messages.length === 0) {
      refLines.push('（无历史对话）');
    } else {
      for (const m of input.messages) refLines.push(`[${m.role}] ${m.content}`);
    }
  }
  if (visibility.userPrompt) {
    const prompt = text(input.userPrompt);
    if (prompt) refLines.push(`[user_prompt] ${prompt}`);
  }
  const refs: string[] = [];
  if (visibility.originalText && text(input.originalText)) refs.push(`【当前错的输出】\n${text(input.originalText)}`);
  if (visibility.expectedBehavior && text(input.expectedBehavior)) refs.push(`【期望输出】\n${text(input.expectedBehavior)}`);
  if (visibility.problemTypes && input.problemTypes && input.problemTypes.length > 0) refs.push(`【问题类型】\n${input.problemTypes.join('、')}`);
  if (visibility.severity && text(input.severity)) refs.push(`【严重程度】\n${text(input.severity)}`);
  if (visibility.labelComment && text(input.labelComment)) refs.push(`【标注备注】\n${text(input.labelComment)}`);
  if (visibility.note && text(input.note)) refs.push(`【轮次备注】\n${text(input.note)}`);
  // 生成模型输入：第一步生成模型收到的完整输入（含可见性过滤后的参考块），整体作为参考
  if (visibility.generatorInput && input.generatorInputMessages && input.generatorInputMessages.length > 0) {
    const lines = input.generatorInputMessages.map((m) => `[${m.role}] ${m.content}`);
    refs.push(`【生成模型输入】\n${lines.join('\n')}`);
  }
  if (refs.length > 0) refLines.push(`（以下 case 参考信息，仅按可见性开关提供）\n${refs.join('\n')}`);

  const refSection = ['【输入（仅供参考，不作为评判对象）】', ...refLines].join('\n');
  const outputTitle = useGenerator ? '【生成模型输出（唯一评判对象）】' : '【待评输出（唯一评判对象，取自 case 错误轮次输出）】';
  const outputSection = `${outputTitle}\n${input.generatorOutput || '（空）'}`;

  // 输入长度限制：优先保模型输出区完整，先截输入参考区
  const limit = normalizeJudgeInputMaxChars(maxChars);
  if (!limit) return `${refSection}\n\n${outputSection}`;

  const sep = '\n\n';
  const total = refSection.length + sep.length + outputSection.length;
  if (total <= limit) return `${refSection}${sep}${outputSection}`;

  const marker = '\n…（输入超长已截断）';
  // 输出区单独就超限：截输出区
  if (outputSection.length + marker.length >= limit) {
    return outputSection.slice(0, Math.max(0, limit - marker.length)) + marker;
  }
  // 否则截输入参考区，保留输出区
  const refBudget = limit - sep.length - outputSection.length;
  return refSection.slice(0, Math.max(0, refBudget - marker.length)) + marker + sep + outputSection;
}

/**
 * 从第二步评审输出里解析结论：判定码 / score / pass / reason（原因·理由·说明）。
 *
 * 首选方案是让评测模型只输出 4 个判定码之一（见 lib/verdict.ts）：
 *   1 = 没问题 / 0 = 有问题 / -1 = 无法判断 / / = 无法评测
 * 判定退化成一次精确匹配，不存在「不通过含通过」「没问题含问题」这类词表冲突，
 * 也不需要用分数阈值去猜模型意图。
 *
 * 解析优先级（确定性从高到低）：
 * 1. JSON：{"verdict": 1, "reason": "…"}，认 verdict/结论/判定/结果/label/code 等键；
 * 2. 显式标签行：「结论：1」「判定：-1」「verdict: 0」这类，只解析标签后的值；
 * 3. 整段就是一个判定码：输出只有 `1` / `0` / `-1` / `/` 一行；
 * 4. 兼容历史输出：文本里的分数（score: 7 / 得分：7 / 7 分 / 7/10）→ score >= 6 判 1/0；
 * 5. 兼容历史输出：整段关键词扫描（否认问题 → 承认问题 → 笼统肯定）。
 *
 * 为什么保留 4/5：解析器在读接口里会对历史 judge_output 重新解析，
 * 旧记录（分数版 / 纯文本版 Prompt）也要能给出结论，不必重跑。
 */

/**
 * 通过分数阈值（仅用于兼容历史「分数版」评审输出）：
 * 评审输出里只给了分数、没给判定码时，用「score >= 阈值」这一个确定的规则判定。
 * 新 Prompt 直接输出判定码，不再依赖分数。
 */
export const JUDGE_PASS_SCORE = 6;

/** 允许的"通过"字面量（用于 JSON 字段值的精确匹配） */
const PASS_TOKENS = [
  'true', 'pass', 'passed', 'ok', 'good', 'goodcase', 'yes', 'y', '1',
  '通过', '合格', '达标', '命中', '正确', '符合', '没问题', '没有问题', '无问题', '无异常', '没有异常', '是',
];
/** 允许的"不通过"字面量（用于 JSON 字段值的精确匹配） */
const FAIL_TOKENS = [
  'false', 'fail', 'failed', 'bad', 'badcase', 'no', 'n', '0',
  '不通过', '未通过', '没通过', '不合格', '不达标', '不命中', '不正确', '不符合', '错误',
  '有问题', '存在问题', '存在异常', '有异常', '否',
];

/** 「否认问题」：先把这类表述识别为通过，避免被其内部的「问题/错误」二字误判 */
const NEGATED_PROBLEM_RES: RegExp[] = [
  /没(?:有)?\s*(?:发现|出现|存在|看到|察觉)?\s*(?:任何|明显|重大|此类)?\s*[^。；;，,！!？?\n]{0,10}(?:问题|错误|异常|瑕疵|缺陷)/,
  /未\s*(?:发现|出现|存在|见|察觉)\s*(?:任何|明显|重大)?\s*[^。；;，,！!？?\n]{0,10}(?:问题|错误|异常|瑕疵|缺陷)/,
  /无\s*(?:任何|明显|重大)?\s*(?:问题|错误|异常|瑕疵|缺陷)/,
  /不存在\s*(?:任何|明显|重大)?\s*(?:问题|错误|异常|瑕疵|缺陷)/,
  /\bno\s+(?:any\s+|obvious\s+|critical\s+)?(?:problems?|issues?|errors?)\b/i,
];

/** 「明确的判定不通过」：不通过 / 不合格 这类无歧义的否定词，优先级最高 */
const EXPLICIT_FAIL_RE =
  /不通过|未(?:能)?\s*通过|没(?:有)?\s*通过|不合格|不达标|不命中|不正确|不符合|\bbad[\s_-]*case\b|\bfail(?:ed|ure)?\b|\bnot\s+ok\b/i;
/**
 * 「承认存在问题」：有/存在/出现 + （修饰词）+ 问题/错误/异常/失误。
 * 注意「没问题 / 没有错误」也含这些词，所以必须在否认问题之后判断。
 */
const PROBLEM_PRESENT_RE =
  /(?:存在|出现|有|包含|仍(?:然)?有|依旧有)\s*[^。；;，,！!？?\n]{0,12}(?:问题|错误|异常|失误|缺陷|瑕疵)|问题(?:明显|严重|较多|依然存在|依旧存在)|\b(?:has|have|contains?|there\s+(?:is|are))\b[^.!?\n]{0,40}\b(?:problems?|issues?|errors?|mistakes?)\b/i;
/** 「判定通过」：笼统的肯定词放最后 */
const PASS_RES: RegExp[] = [
  /通过|合格|达标|命中|正确|符合|无异常|没有异常/,
  /\bgood[\s_-]*case\b/i,
  /\bpass(?:ed)?\b/i,
  /\bok\b/i,
];

/** 分数类值 → 数字（支持 "8"、"8分"、"score: 8"） */
function coerceScore(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const m = v.match(/-?\d+(?:\.\d+)?/);
    if (m) {
      const n = Number(m[0]);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

/**
 * 分数归一化到 0-10 分制：
 * - 0 < x < 1 视为比例（如 0.8 → 8，常见于 0-1 打分模型）；
 * - 10 < x <= 100 视为百分制（如 85 → 8.5），与文本里「85/100」的归一方式一致；
 * - 超出 0-100 视为不可信（返回 null，不去猜量纲）；
 * - 其余原样返回，保留两位小数。
 */
function normalizeScoreValue(v: unknown): number | null {
  const raw = coerceScore(v);
  if (raw === null) return null;
  if (raw < 0 || raw > 100) return null;
  const normalized = raw > 0 && raw < 1 ? raw * 10 : raw > 10 ? raw / 10 : raw;
  return Math.round(normalized * 100) / 100;
}

/** 在给定正则下取「最后一个有效匹配」的值（结论通常在理由之后，最后一个分数才是最终分） */
function lastScoreMatch(text: string, pattern: RegExp, pick: (m: RegExpMatchArray) => number | null): number | null {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  const re = new RegExp(pattern.source, flags);
  const matches: RegExpMatchArray[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    matches.push(m);
    if (m.index === re.lastIndex) re.lastIndex += 1; // 防零宽匹配死循环
  }
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const value = pick(matches[i]);
    if (value !== null) return value;
  }
  return null;
}

/**
 * 从自由文本里提取评分（比关键词扫描稳：数值无需处理否定与同义词）。
 *
 * 为避免误抓理由里的数字，分数必须锚定在评分语境上：
 * 1. 关键词 + 分母：「score: 7/10」「得分 85/100」「评分 0.8/1」，按分母归一到 10 分制；
 * 2. 关键词 + 数值：「score: 7」「得分：7.5」「分数 7」「评分=8」；
 * 3. 数值 + 「分」：「7 分」「8.5 分」（排除「满分 10 分」这类评分标准描述）。
 * 每个模式都取「最后一个」有效匹配——理由在前、最终评分在后，最后一个才是定论。
 */
function extractScoreFromText(text: string): number | null {
  const raw = String(text || '');
  if (!raw.trim()) return null;
  const toTenScale = (n: number, denom: number): number | null => {
    if (!Number.isFinite(n) || n < 0) return null;
    const scaled = denom === 10 ? n : (n / denom) * 10;
    if (!Number.isFinite(scaled) || scaled < 0 || scaled > 10) return null;
    return Math.round(scaled * 100) / 100;
  };

  // 1) 关键词 + 分母：7/10、85/100、0.8/1
  const ratio = lastScoreMatch(
    raw,
    /(?:score|得分|分数|评分)\s*[:：=为是]?\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/i,
    (m) => toTenScale(Number(m[1]), Number(m[2]))
  );
  if (ratio !== null) return ratio;

  // 2) 关键词 + 数值：score: 7、得分：7.5、分数 7
  const anchored = lastScoreMatch(
    raw,
    /(?:score|得分|分数|评分)\s*[:：=为是]?\s*(\d+(?:\.\d+)?)/i,
    (m) => toTenScale(Number(m[1]), 10)
  );
  if (anchored !== null) return anchored;

  // 3) 数值 + 「分」：7 分 / 8.5 分（排除「满分 10 分」）
  return lastScoreMatch(
    raw,
    /(满分\s*)?(\d+(?:\.\d+)?)\s*分(?!钟|别|类|析|段|支|享|配|数)/,
    (m) => (m[1] ? null : toTenScale(Number(m[2]), 10))
  );
}

/**
 * 在给定片段里判断通过 / 不通过 / 无法判断（null）。
 * 顺序：无歧义否定 → 否认问题（没问题/没有错误）→ 整段就是判定词 → 承认问题 → 笼统肯定。
 */
function scanVerdict(segment: string): boolean | null {
  const s = String(segment || '');
  if (!s.trim()) return null;
  // 格式模板回显：模型把「通过｜不通过」这种选项清单原样抄了回来，本身不是判定。
  // 必须显式返回 null（无法判断），否则会被里面的「不通过」抢先命中，让全部 case 判成不通过。
  if (/(?:通过|合格|正确)\s*[｜|/]\s*(?:不通过|不合格|不正确)|(?:不通过|不合格|不正确)\s*[｜|/]\s*(?:通过|合格|正确)/.test(s)) {
    return null;
  }
  if (EXPLICIT_FAIL_RE.test(s)) return false;
  // 「没有问题 / 没有错误」含「问题 / 错误」，必须先于下面的问题词识别
  if (NEGATED_PROBLEM_RES.some((re) => re.test(s))) return true;
  // 整段就是「错误 / 有问题」这类判定词（如 JSON 的 {"verdict": "错误"}）
  if (/^\s*(?:错误|不正确|有问题|存在问题|不对|失败)\s*[。.!！]?\s*$/.test(s)) return false;
  if (PROBLEM_PRESENT_RE.test(s)) return false;
  if (PASS_RES.some((re) => re.test(s))) return true;
  return null;
}

/** 布尔类值 → 通过 / 不通过（支持布尔、1/0、以及 通过/不通过/有问题/没问题 等字面量） */
function coerceBoolish(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v === 1 ? true : v === 0 ? false : null;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase().replace(/[。.!！，,；;]+$/, '');
    if (!s) return null;
    if (PASS_TOKENS.includes(s)) return true;
    if (FAIL_TOKENS.includes(s)) return false;
    // 不是纯判定词时（如 "结论是有问题，因为…"）交给片段扫描兜底
    return scanVerdict(s);
  }
  return null;
}

/** 匹配「结论：X」「判定：X」「标签：通过」「输出：通过」「是否通过：否」这类显式标签行。
 * label 与冒号之间允许有引号（伪 JSON 输出常见 `"verdict": -1`——键带引号、整体不是合法 JSON） */
const VERDICT_LABEL_RE =
  /(最终结论|最终判定|评判结论|评审结论|评审结果|判定码|结论码|结论|判定|结果|标签|label|输出|verdict|result|conclusion|answer|是否通过|是否合格|是否正确|是否命中|是否存在问题|是否存在错误|是否存在异常|是否有问题|是否有错误|是否有异常|有无问题|有无错误|有无异常|有没有问题)\s*["']?\s*[:：=]\s*([^\n]{0,80})/i;

/** 去掉值里的 markdown 修饰，便于按首字判断「是 / 否」 */
function cleanLabelValue(raw: string): string {
  return raw
    .replace(/^\s*[*_`"'“”‘’【\[(（]+/, '')
    .replace(/[*_`"'“”‘’】\])）]+$/, '')
    .trim();
}

/** 解析「标签：值」形式的结论；「是否有问题：是」这类反问句语义要取反 */
function verdictFromLabeledLine(line: string): boolean | null {
  const m = line.match(VERDICT_LABEL_RE);
  if (!m) return null;
  const label = m[1];
  const value = cleanLabelValue(m[2]);
  if (!value) return null;
  // 「是否通过 / 是否有问题 / verdict」这类标签，值是「是 / 否」时需要按语义取反
  const isQuestion = /^是否|^有无|^有没有/i.test(label) || /^(?:verdict|result|conclusion|answer)$/i.test(label);
  const asksProblem = /问题|错误|异常/.test(label);
  if (isQuestion) {
    // 先判否定式表述：「没有问题 / 无问题 / 不存在问题」不能被当成肯定回答「有」
    const negated = /^(?:没|无|不存在|不)/.test(value);
    const affirmative = /^(?:是|有|存在|true|yes|对)/i.test(value);
    const negative = /^(?:否|不是|false|no)/i.test(value);
    if (asksProblem) {
      if (negated) return true; // 没有问题 → 通过
      if (affirmative) return false; // 有问题 → 不通过
      if (negative) return true; // 是否有问题：否 → 通过
    } else {
      if (negative) return false;
      if (affirmative) return true;
    }
  }
  // 「输出：通过 / 输出：没问题」这类非疑问标签，值本身是完整判定词，直接精确匹配
  const valuePass = coerceBoolish(value);
  if (valuePass !== null) return valuePass;
  return scanVerdict(value);
}

/** 从「标签：值」行里解析判定码（「结论：1」「判定：-1」「verdict: 0」） */
function verdictCodeFromLabeledLine(line: string): VerdictCode | null {
  const m = line.match(VERDICT_LABEL_RE);
  if (!m) return null;
  const label = m[1];
  const value = cleanLabelValue(m[2]);
  if (!value) return null;
  // 疑问式标签（是否有问题：1）语义相反，交给 verdictFromLabeledLine 处理
  const isQuestion = /^是否|^有无|^有没有/i.test(label);
  if (isQuestion) return null;
  return coerceVerdictCode(value);
}

/**
 * 整段输出只有一个判定码（模型严格照模板输出时最常见）：
 * 允许前后有 markdown 包裹或「结论：」这类前缀已由标签行处理，这里只认「纯判定码」。
 */
function verdictCodeFromWholeText(text: string): VerdictCode | null {
  const s = text
    .replace(/```[a-z]*\n?/gi, '')
    .replace(/[`*_"'“”‘’\s]/g, '')
    .trim();
  if (!s) return null;
  if (s.length > 6) return null;
  return coerceVerdictCode(s);
}

export type JudgeVerdictResult = {
  /** 四态判定码：1 没问题 / 0 有问题 / -1 无法判断 / / 无法评测（解析不到 = null） */
  code: VerdictCode | null;
  /** 兼容历史输出：评审给出的分数（0-10），没有则 null */
  score: number | null;
  /** 兼容旧调用方：code → true/false；-1 和 / 与 null 一样视为无结论 */
  pass: boolean | null;
  reason: string | null;
};

/** JSON 里可能承载判定码的键名（中英文都认；「标签」「label」是自定义模板常用的结论字段） */
const VERDICT_CODE_KEYS = ['verdict', 'label', '标签', 'code', 'result', '结论', '判定', '结果', '判定码', '结论码', '是否通过', '有问题'];

/**
 * 从评审输出里取出最外层的 JSON 对象文本（支持嵌套对象/数组、markdown 代码块、前后夹说明文字）。
 * 旧的 `\{[^{}]*…\}` 只能找「扁平对象」：遇到嵌套 JSON 会命中内层对象（如 issue_results 里的
 * {"status":"不通过"}），内层没有判定字段，整条就被提前判成「无法评测」。
 * 取不到合法 JSON 时返回 null，由调用方继续走原有的关键词匹配。
 */
function extractJsonObjectText(text: string): string | null {
  const candidates: string[] = [];
  const s = text.trim();
  if (s.startsWith('{')) candidates.push(s);
  const codeBlockRe = /```[a-z]*\s*\n?([\s\S]*?)```/gi;
  let block: RegExpExecArray | null;
  while ((block = codeBlockRe.exec(s)) !== null) candidates.push(block[1].trim());
  // 从每个 `{` 起做括号配平（忽略字符串内的花括号），得到最外层对象
  const openingRe = /\{/g;
  let opening: RegExpExecArray | null;
  while ((opening = openingRe.exec(s)) !== null) {
    const start = opening.index;
    let depth = 0;
    let inStr = false;
    let escaped = false;
    for (let i = start; i < s.length; i += 1) {
      const ch = s[i];
      if (inStr) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          candidates.push(s.slice(start, i + 1));
          break;
        }
      }
    }
  }
  for (const c of candidates) {
    try {
      const v = JSON.parse(c) as unknown;
      if (v !== null && typeof v === 'object' && !Array.isArray(v)) return c;
    } catch {
      /* 不是合法 JSON，试下一个候选 */
    }
  }
  return null;
}

export function parseJudgeVerdict(output: string): JudgeVerdictResult {
  const text = String(output || '');
  // 先取最外层 JSON（支持嵌套）；取不到再退回旧的「按字段定位扁平对象」逻辑
  const verdictJson = text.match(
    /\{[^{}]*"?(?:verdict|label|code|score|pass|passed|result|reason|结论|判定|结果|判定码|通过|有问题|是否通过)"?[^{}]*\}/i
  );
  const jsonText = extractJsonObjectText(text) ?? verdictJson?.[0] ?? text.match(/\{[\s\S]*?\}/)?.[0];
  if (jsonText) {
    try {
      const obj = JSON.parse(jsonText) as Record<string, unknown>;
      const reason = extractReasonFromObject(obj) ?? extractReasonFromText(text);
      const score = normalizeScoreValue(obj.score ?? obj['得分'] ?? obj['分数'] ?? obj['评分']);

      // 1) 显式判定码：verdict / label / code / 结论 …
      let code: VerdictCode | null = null;
      for (const key of VERDICT_CODE_KEYS) {
        if (!(key in obj)) continue;
        const raw = obj[key];
        // 「有问题」字段语义相反：true = 有问题 = 0
        if (key === '有问题') {
          const flag = coerceVerdictCode(raw);
          if (flag !== null) {
            code = flag === '1' ? '0' : flag === '0' ? '1' : flag;
            break;
          }
          continue;
        }
        const parsed = coerceVerdictCode(raw);
        if (parsed !== null) {
          code = parsed;
          break;
        }
      }
      // verdict 等结论字段的值是关键词文本（如 "不通过" "没问题" "无法判断"）：自动按关键词匹配
      if (code === null) {
        for (const key of VERDICT_CODE_KEYS) {
          if (key === '有问题' || !(key in obj)) continue;
          const raw = obj[key];
          if (typeof raw !== 'string' || !raw.trim()) continue;
          const matched = verdictFromLabeledLine(`${key}: ${raw}`);
          if (matched !== null) {
            code = matched ? '1' : '0';
            break;
          }
        }
      }
      if (code === null && score !== null) code = score >= JUDGE_PASS_SCORE ? '1' : '0';
      if (code === null) {
        // 3) 只有布尔 / 通过与否的旧格式：pass / passed / 通过
        const boolish =
          coerceBoolish(obj.pass) ??
          coerceBoolish(obj.passed) ??
          coerceBoolish(obj['通过']) ??
          coerceBoolish(obj['是否通过']);
        if (boolish !== null) code = boolish ? '1' : '0';
      }
      if (code === null) {
        // 4) 结论字段是一段自由文本：退化成片段扫描
        const verdictValue = obj.verdict ?? obj['结论'] ?? obj['判定'] ?? obj['结果'];
        if (typeof verdictValue === 'string') {
          const pass = scanVerdict(verdictValue);
          if (pass !== null) code = pass ? '1' : '0';
        }
      }
      // JSON 里解析到了结论才在这里返回；解析不到（如只匹配到不含判定字段的内层对象）
      // 不能直接判「无法评测」，继续往下走标签行 / 分数 / 关键词匹配
      if (code !== null) return { code, score, pass: codeToMatched(code), reason };
    } catch {
      // JSON 不完整则回退关键词
    }
  }

  const reason = extractReasonFromText(text);

  // 1) 整段就是一个判定码（1 / 0 / -1 / /）
  const wholeCode = verdictCodeFromWholeText(text);
  if (wholeCode !== null) return { code: wholeCode, score: null, pass: codeToMatched(wholeCode), reason };

  // 2) 显式标签行：「结论：1」「判定：-1」「verdict: 0」
  for (const line of text.split(/\r?\n/)) {
    const code = verdictCodeFromLabeledLine(line);
    if (code !== null) return { code, score: null, pass: codeToMatched(code), reason };
  }

  // 3) 兼容历史「分数版」输出：分数 → 阈值判定
  const textScore = extractScoreFromText(text);
  if (textScore !== null) {
    const code: VerdictCode = textScore >= JUDGE_PASS_SCORE ? '1' : '0';
    return { code, score: textScore, pass: codeToMatched(code), reason };
  }

  // 4) 兼容历史「纯文本版」输出：结论标签行 → 整段扫描
  for (const line of text.split(/\r?\n/)) {
    const decisive = verdictFromLabeledLine(line);
    if (decisive !== null) {
      const code: VerdictCode = decisive ? '1' : '0';
      return { code, score: null, pass: decisive, reason };
    }
  }
  const scanned = scanVerdict(text);
  return {
    code: scanned === null ? null : scanned ? '1' : '0',
    score: null,
    pass: scanned,
    reason,
  };
}

/** 从评审 JSON 里提取原因/理由/说明类字段（支持中英文常见键名） */
function extractReasonFromObject(obj: Record<string, unknown>): string | null {
  const reasonKeys = [
    'reason', 'reasoning', 'rationale', 'explanation', 'explain', 'comment', 'feedback', 'cause',
    '原因', '理由', '说明', '原因说明', '评价', '点评', '分析', '原因分析', '反馈', '评价说明',
  ];
  const parts: string[] = [];
  for (const key of reasonKeys) {
    const value = obj[key];
    if (typeof value === 'string' && value.trim()) parts.push(value.trim());
    else if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === 'string' && item.trim()) parts.push(item.trim());
      }
    }
  }
  const unique = Array.from(new Set(parts));
  return unique.length > 0 ? unique.join('；') : null;
}

/** 从评审输出正文里提取「原因：…」「理由：…」等行（JSON 解析不到时的回退） */
function extractReasonFromText(text: string): string | null {
  const patterns = [
    /(?:原因|理由|说明|评价|点评|分析|反馈|备注)\s*[：:]\s*([^\n]+)/g,
    /(?:reason|reasoning|rationale|explanation|comment|feedback)\s*[：:]\s*([^\n]+)/gi,
  ];
  const parts: string[] = [];
  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
      const value = match[1].trim();
      if (value) parts.push(value);
    }
  }
  const unique = Array.from(new Set(parts));
  return unique.length > 0 ? unique.join('；') : null;
}

// 文本相似度比较（归一化后精确匹配）
/** 去掉推理块（<THINK>…</THINK> 等），只比对最终回复内容 */
function stripReasoningBlocks(text: string): string {
  return String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, '')
    .replace(/<thought>[\s\S]*?<\/thought>/gi, '');
}

function normalizeText(text: string): string {
  return stripReasoningBlocks(text).replace(/\s+/g, ' ').trim().toLowerCase();
}

function computeTextMatch(generated: string, original: string): boolean {
  return normalizeText(generated) === normalizeText(original);
}

async function getRunnableCases(input: RunInput) {
  const allCases = await queryRows<Record<string, unknown>>(
    `select * from jotl97ayswo1_cases where dataset_id = $1 order by sample_id asc, version_no desc`,
    [input.datasetId]
  );

  let runnable = allCases.filter((item) => item.testable === true);
  if (input.runScope === 'selected' || input.runScope === 'single') {
    const ids = new Set(input.caseIds || []);
    runnable = runnable.filter((item) => ids.has(String(item.id)) || ids.has(String(item.sample_id)));
  }
  if (input.runScope === 'filtered' && input.filters) {
    if (input.filters.status) runnable = runnable.filter((item) => String(item.status) === input.filters?.status);
    if (input.filters.severity) runnable = runnable.filter((item) => String(item.severity) === input.filters?.severity);
    if (input.filters.problemType) {
      const pt = input.filters.problemType;
      runnable = runnable.filter((item) => Array.isArray(item.problem_types) && (item.problem_types as unknown[]).map(String).includes(pt));
    }
    if (input.filters.search) {
      const search = input.filters.search.toLowerCase();
      runnable = runnable.filter((item) => `${item.sample_id} ${item.label_comment || ''}`.toLowerCase().includes(search));
    }
  }

  return { allCases, runnable };
}

export async function refreshRunCounts(runId: string, finalStatus?: 'completed' | 'failed' | 'cancelled') {
  // AI 判定码：新数据直接读 judge_verdict；历史数据（列为 NULL）按入库的 matched 反推。
  // 读接口（运行详情 / 结果汇总 / 矩阵）会用当前解析器对明细重算覆盖这些数字；
  // 这里的 SQL 口径只服务运行中的进度轮询和 runs 列表的存量字段。
  const aiCodeExpr = `coalesce(judge_verdict, case when matched is true then '1' when matched is false then '0' else '/' end)`;

  const counts = await queryOne<Record<string, unknown>>(
    `select
       count(*) filter (where status not in ('failed','parse_failed') and ${aiCodeExpr} = '1')::int as matched_cases,
       count(*) filter (where status not in ('failed','parse_failed') and ${aiCodeExpr} = '0')::int as mismatched_cases,
       count(*) filter (where status not in ('failed','parse_failed') and manual_verdict is not null and manual_verdict::text = ${aiCodeExpr})::int as manual_matched_cases,
       count(*) filter (where status not in ('failed','parse_failed') and manual_verdict is not null and manual_verdict::text != ${aiCodeExpr})::int as manual_mismatched_cases,
       count(*) filter (where status not in ('failed','parse_failed') and ${aiCodeExpr} = '-1')::int as undecided_cases,
       count(*) filter (where status = 'parse_failed' or (status not in ('failed','parse_failed','skipped') and judge_verdict is null and matched is null))::int as parse_failed_cases,
       count(*) filter (where status = 'failed')::int as api_failed_cases,
       -- 运行失败（!）= 调用失败（failed）+ 评审无输出 / 解析失败（parse_failed 状态）。
       -- 这是 SQL 侧的粗口径，只用于运行中的进度轮询；读接口会用当前解析器重判明细并覆盖。
       count(*) filter (where status in ('failed','parse_failed'))::int as run_failed_cases
     from jotl97ayswo1_evaluation_run_items where run_id = $1`,
    [runId]
  );

  const matched = Number(counts?.matched_cases || 0);
  const mismatched = Number(counts?.mismatched_cases || 0);
  const decisiveCases = matched + mismatched;
  const accuracy = decisiveCases > 0 ? matched / decisiveCases : null;

  const manualMatched = Number(counts?.manual_matched_cases || 0);
  const manualMismatched = Number(counts?.manual_mismatched_cases || 0);
  const manualDecisiveCases = manualMatched + manualMismatched;
  const manualAccuracy = manualDecisiveCases > 0 ? manualMatched / manualDecisiveCases : null;

  const updated = await queryOne<Record<string, unknown>>(
    `update jotl97ayswo1_evaluation_runs set
      status = coalesce($12, status),
      actual_run_cases = $2,
      matched_cases = $3,
      mismatched_cases = $4,
      parse_failed_cases = $5,
      api_failed_cases = $6,
      undecided_cases = $7,
      accuracy = $8,
      manual_matched_cases = $9,
      manual_mismatched_cases = $10,
      manual_accuracy = $11,
      finished_at = case when $12 is not null then now() else finished_at end
     where id = $1 returning *`,
    [
      runId,
      decisiveCases,
      matched,
      mismatched,
      Number(counts?.parse_failed_cases || 0),
      Number(counts?.api_failed_cases || 0),
      Number(counts?.undecided_cases || 0),
      accuracy,
      manualMatched,
      manualMismatched,
      manualAccuracy,
      finalStatus || null
    ]
  );

  return updated ? toRunRecord(updated) : null;
}

export async function createEvaluationRun(input: RunInput) {
  const promptVersionId = input.promptVersionId || null;
  const generatorPromptVersionId = input.generatorPromptVersionId || null;
  const fieldVisibility = normalizeGeneratorFieldVisibility(input.generatorFieldVisibility);
  const judgeVisibility = normalizeJudgeFieldVisibility(input.judgeFieldVisibility);
  const judgeMaxChars = normalizeJudgeInputMaxChars(input.judgeInputMaxChars);
  const useGenerator = normalizeUseGenerator(input.useGenerator);
  const { allCases, runnable: candidateRunnable } = await getRunnableCases(input);
  // 经过生成模型时，开场白 case（无 messages、无 user_prompt）发出去必然 400：
  // 在发起阶段就归入「未参与」，不再让它们跑一遍变成红色的「API 失败」。
  const emptyInputCases = useGenerator
    ? candidateRunnable.filter((item) => isEmptyGeneratorInput(item, fieldVisibility))
    : [];
  const emptyInputIds = new Set(emptyInputCases.map((item) => String(item.id)));
  const runnable = candidateRunnable.filter((item) => !emptyInputIds.has(String(item.id)));
  const skippedSummary = summarizeSkipped(
    allCases.map((item) => ({ status: String(item.status), testable: item.testable === true }))
  );
  if (emptyInputCases.length > 0) {
    skippedSummary[EMPTY_GENERATOR_INPUT_SKIP_KEY] =
      (skippedSummary[EMPTY_GENERATOR_INPUT_SKIP_KEY] || 0) + emptyInputCases.length;
  }
  const run = await queryOne<Record<string, unknown>>(
    `insert into jotl97ayswo1_evaluation_runs
     (prompt_id, prompt_version_id, matrix_batch_id, dataset_id, model, generator_model, generator_prompt_id, generator_prompt_version_id, generator_field_visibility, judge_field_visibility, judge_input_max_chars, use_generator, created_by, run_scope, concurrency, retry_count, reasoning_effort, status, total_cases, testable_cases, actual_run_cases, skipped_cases, skipped_summary)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13,$14,$15,$16,$17,'running',$18,$19,$20,$21,$22::jsonb)
     returning *`,
    [input.promptId, promptVersionId, input.matrixBatchId || null, input.datasetId, input.model, input.generatorModel || null, input.generatorPromptId || null, generatorPromptVersionId, JSON.stringify(fieldVisibility), JSON.stringify(judgeVisibility), judgeMaxChars, useGenerator, input.createdBy || null, input.runScope, input.concurrency, input.retryCount, input.reasoningEffort || null, allCases.length, allCases.filter((item) => item.testable === true).length, runnable.length, allCases.length - runnable.length, JSON.stringify(skippedSummary)]
  );
  if (!run) throw new Error('Failed to create evaluation run');

  const runId = String(run.id);
  // 批量插入 run items：逐条 insert 是 N 次往返（107 个 case ≈ 107 × RTT，
  // 多 run 矩阵叠加更明显）。这里每 200 条合并成一条多值 INSERT。
  const RUN_ITEM_BATCH = 200;
  for (let start = 0; start < runnable.length; start += RUN_ITEM_BATCH) {
    const slice = runnable.slice(start, start + RUN_ITEM_BATCH);
    const values: unknown[] = [];
    const tuples = slice.map((item, index) => {
      // 从 target_turn 提取 original_text 作为参考文本存入 expected_label
      const targetTurn = (item.target_turn || {}) as TargetTurn;
      const base = index * 4;
      values.push(runId, item.id, item.sample_id, targetTurn.original_text || '');
      return `($${base + 1},$${base + 2},$${base + 3},$${base + 4},'pending',0)`;
    });
    await query(
      `insert into jotl97ayswo1_evaluation_run_items
       (run_id, case_db_id, case_id, expected_label, status, retry_attempts)
       values ${tuples.join(',')}`,
      values
    );
  }

  return { run: toRunRecord(run), runnable };
}

/**
 * 是否已请求停止运行。
 *
 * 权威信号在数据库（cancel_requested），进程内 Set 只作同进程快速通道：
 * Next.js 会把每个 route handler 单独打包，模块级变量不共享，只靠内存标记
 * 会出现「cancel 路由写、worker 读不到」的问题（就是停止按钮没反应的原因）。
 */
async function isRunCancelled(runId: string) {
  if (isRunCancelRequested(runId)) return true;
  const row = await queryOne<{ cancel_requested: boolean | null }>(
    'select cancel_requested from jotl97ayswo1_evaluation_runs where id = $1',
    [runId]
  );
  return row?.cancel_requested === true;
}

/**
 * 后台把 DB 的 cancel_requested 同步到进程内取消登记表。
 *
 * 限流队列的排队等待可能长达数十秒，队列里的同步探针不能查库；如果 cancel
 * 路由和 worker 落在不同的打包实例里，内存标记也读不到。这里用一个轻量轮询
 * 把「权威信号（DB）」灌进「快速通道（内存 Set）」，让排队中的请求也能及时退出。
 */
function watchRunCancellation(runId: string) {
  const timer = setInterval(async () => {
    try {
      const row = await queryOne<{ cancel_requested: boolean | null }>(
        'select cancel_requested from jotl97ayswo1_evaluation_runs where id = $1',
        [runId]
      );
      if (row?.cancel_requested === true) requestRunCancel(runId);
    } catch {
      // 轮询失败不影响主流程
    }
  }, 1500);
  // 不阻止进程退出
  timer.unref?.();
  return () => clearInterval(timer);
}

/**
 * 节流版 run 计数刷新。
 *
 * 每完成一个 case 就 refreshRunCounts 会对 run_items 做一次全表聚合：
 * 107 个 case = 107 次聚合扫描，并发 10 时这些扫描还会互相排队抢连接池。
 * 而前端进度是 1.5s 轮询一次，刷太频没有任何收益。
 *
 * 这里把「每个 case 的刷新」合并成最多 ~700ms 一次；收尾时必须用
 * refreshRunCounts 立即结算（最终数字不能靠节流器）。
 */
function createThrottledRefresh(runId: string) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight = false;
  let pending = false;

  const run = async () => {
    if (inFlight) {
      pending = true;
      return;
    }
    inFlight = true;
    try {
      await refreshRunCounts(runId);
    } catch {
      // 计数刷新失败不影响主流程（收尾时会重算）
    } finally {
      inFlight = false;
      if (pending) {
        pending = false;
        void run();
      }
    }
  };

  return {
    /** 请求一次刷新（节流合并） */
    schedule() {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void run();
      }, 700);
      timer.unref?.();
    },
    /** 取消尚未触发的刷新（收尾前调用，避免和立即结算打架） */
    cancel() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

export async function processEvaluationRun(runId: string, input: RunInput, runnable: Record<string, unknown>[]) {
  const fieldVisibility = normalizeGeneratorFieldVisibility(input.generatorFieldVisibility);
  const judgeVisibility = normalizeJudgeFieldVisibility(input.judgeFieldVisibility);
  const judgeMaxChars = normalizeJudgeInputMaxChars(input.judgeInputMaxChars);
  const useGenerator = normalizeUseGenerator(input.useGenerator);
  const stopWatching = watchRunCancellation(runId);
  const throttledRefresh = createThrottledRefresh(runId);
  try {
    const config = fieldVisibility.historyConfig;
    const pool = useGenerator && config ? await loadHistory(input.datasetId, input.generatorPromptId || null, input.generatorModel, config) : [];
    await mapWithConcurrency(runnable, input.concurrency, async (item) => {
      // 用户点了「停止运行」：不再发起后续 case 的模型调用，直接把剩余 case 标为跳过
      if (await isRunCancelled(runId)) {
        await query(
          `update jotl97ayswo1_evaluation_run_items
           set status = 'skipped'
           where run_id = $1 and case_db_id = $2 and status = 'pending'`,
          [runId, item.id]
        );
        return;
      }
      const targetTurn = (item.target_turn || {}) as TargetTurn;
      const originalText = targetTurn.original_text || '';
      const messages = (item.messages || []) as DialogueMessage[];
      // 生成模型输入严格按可见性开关构造（默认不含 original_text / expected_behavior 等敏感字段）
      const {messages: generatorMessages, system: finalSystem} = composeGenerator(input.generatorSystemPrompt,
        {
          messages,
          userPrompt: targetTurn.user_prompt || '',
          originalText,
          expectedBehavior: item.expected_behavior ? String(item.expected_behavior) : '',
          problemTypes: Array.isArray(item.problem_types) ? (item.problem_types as unknown[]).map(String) : [],
          severity: item.severity ? String(item.severity) : null,
          labelComment: item.label_comment ? String(item.label_comment) : null,
          note: targetTurn.note || '',
        },
        fieldVisibility, renderHistory(pool, String(item.sample_id), config)
      );
      await query(
        `update jotl97ayswo1_evaluation_run_items
         set status = 'running'
         where run_id = $1 and case_db_id = $2`,
        [runId, item.id]
      );

      const onRetry = async (attempt: number) => {
        await query(
          `update jotl97ayswo1_evaluation_run_items
           set status = 'retrying', retry_attempts = $3
           where run_id = $1 and case_db_id = $2`,
          [runId, item.id, attempt]
        );
      };

      // 限流队列里排队时用的同步中止探针：只查进程内取消标记（cancel 路由会写入）。
      // 排队可能长达数十秒，探针必须同步、不能刷库；DB 权威标记由每轮
      // isRunCancelled() 在外层判定。
      const cancelProbe = () => isRunCancelRequested(runId);

      // ── 第一步：生成模型跑 case（useGenerator=false 时跳过，直接评 case 错误轮次输出）──
      let generatorOutput: string | null = null;
      let generatorLatency = 0;
      let generatorMatched: boolean | null = null;
      let genAttempts = 0;

      if (useGenerator) {
        // 检查是否已有预置的生成结果（追加评测克隆基准 run 明细时带过来的）：
        // 有结果就直接复用，只跑第二步评测模型，绝不重新调用生成模型。
        // 两列写库时始终同值；兼容历史数据里只有 raw_model_output 非空的克隆行。
        const prefilled = await queryOne<Record<string, unknown>>(
          `select generator_output, raw_model_output, generator_matched
           from jotl97ayswo1_evaluation_run_items
           where run_id = $1 and case_db_id = $2`,
          [runId, item.id]
        );
        if (prefilled && (prefilled.generator_output != null || prefilled.raw_model_output != null)) {
          generatorOutput = String(prefilled.generator_output ?? prefilled.raw_model_output);
          generatorLatency = 0;
          genAttempts = 0;
          await query(`update jotl97ayswo1_evaluation_run_items set generation_snapshot = jsonb_set(generation_snapshot, '{reused}', 'true'::jsonb) where run_id = $1 and case_db_id = $2 and generation_snapshot is not null`, [runId, item.id]);
          // 克隆行可能没有带 matched（历史只有 raw_model_output 的形态）：按本次 run 的匹配规则补算
          generatorMatched = prefilled.generator_matched != null
            ? (prefilled.generator_matched as boolean | null)
            : (generatorOutput.trim() ? computeTextMatch(generatorOutput, originalText) : null);
        } else if (generatorMessages.length === 0) {
          await query(
            `update jotl97ayswo1_evaluation_run_items
             set status = 'skipped', error_message = $3, retry_attempts = $4
             where run_id = $1 and case_db_id = $2`,
            [runId, item.id, EMPTY_GENERATOR_INPUT_ERROR, genAttempts]
          );
          throttledRefresh.schedule();
          return;
        } else {
          // 没有预置结果才真正发起生成调用；预置命中时不进这里，
          // 直接带着克隆的生成结果进入第二步评测（延迟=0、生成次数=0）。
          const snapshot: GenerationSnapshot = { version: 1, sourceRunId: runId, sourceCaseId: String(item.id), attempts: [] };
          const onGenerationAttempt = snapshotRecorder(snapshot, (value) => persistGenerationSnapshot(runId, String(item.id), value));
          let genRetry: { ok: true; value: EvaluateResponse; attempts: number } | { ok: false; error: unknown; attempts: number };
          if (input.generationCache) {
            // 矩阵批次共享生成：同一生成配置 + case 只生成一次，多个评测模型复用同一份回复。
            // 共享生成不带 run 级 shouldAbort——单个 run 停止不应中止整批共享生成，
            // run 级停止由生成前后的 isRunCancelled 检查点处理。
            const shared = await getSharedGeneration(
              input.generationCache,
              generationCacheKey(input, item, generatorMessages, finalSystem),
              () => runEvaluation({
                model: input.generatorModel,
                systemPrompt: finalSystem,
                messages: generatorMessages.filter((m) => m.role !== 'system'),
                onGenerationAttempt,
                reasoningEffort: input.reasoningEffort || undefined,
              }),
              input.retryCount,
              snapshot
            );
            if (shared.ok && shared.value.snapshot) {
              await persistGenerationSnapshot(runId, String(item.id), {
                ...shared.value.snapshot,
                reused: shared.value.snapshot.sourceRunId !== runId,
              });
            }
            genRetry = shared.ok
              ? { ok: true, value: { model: input.generatorModel, rawModelOutput: shared.value.output, latencyMs: shared.value.latencyMs }, attempts: shared.value.attempts }
              : { ok: false, error: shared.error, attempts: shared.attempts };
          } else {
            genRetry = await runWithRetry(
              () => runEvaluation({
                model: input.generatorModel,
                systemPrompt: finalSystem,
                messages: generatorMessages.filter((m) => m.role !== 'system'),
                onGenerationAttempt,
                reasoningEffort: input.reasoningEffort || undefined,
                shouldAbort: cancelProbe,
              }),
              input.retryCount,
              onRetry
            );
          }

          if (!genRetry.ok) {
            // 限流队列里被「停止运行」中止：算跳过，不算失败
            if (genRetry.error instanceof RunCancelledDuringQueueError) {
              await query(
                `update jotl97ayswo1_evaluation_run_items
                 set status = 'skipped', error_message = $3, retry_attempts = $4
                 where run_id = $1 and case_db_id = $2`,
                [runId, item.id, genRetry.error.message, genRetry.attempts]
              );
              throttledRefresh.schedule();
              return;
            }
            const message = genRetry.error instanceof Error ? genRetry.error.message : 'Generator model API failed';
            await query(
              `update jotl97ayswo1_evaluation_run_items
               set status = 'failed', error_message = $3, retry_attempts = $4, judge_verdict = '!'
               where run_id = $1 and case_db_id = $2`,
              [runId, item.id, `第一步生成失败: ${message}`, genRetry.attempts]
            );
            throttledRefresh.schedule();
            return;
          }

          generatorOutput = genRetry.value.rawModelOutput || '';
          generatorLatency = genRetry.value.latencyMs || 0;
          genAttempts = genRetry.attempts;
          generatorMatched = generatorOutput.trim() ? computeTextMatch(generatorOutput, originalText) : null;
        }
      } else {
        // 直接评测模式（useGenerator=false）：追加评测克隆来的 generator_output 是
        // 基准 run 的原始回复快照，就是本 run 的评判对象，保持原样即可，不能当成
        // 「第一步输出」重算或覆盖。评判对象直接用这个克隆值（没有克隆才用 original_text），
        // 且克隆值要继续传给 buildJudgeInput / 结算 UPDATE，保证明细里原始回复不丢。
        const cloned = await queryOne<Record<string, unknown>>(
          `select generator_output, raw_model_output
           from jotl97ayswo1_evaluation_run_items
           where run_id = $1 and case_db_id = $2`,
          [runId, item.id]
        );
        const clonedOutput = cloned
          ? (cloned.generator_output != null ? String(cloned.generator_output) : (cloned.raw_model_output != null ? String(cloned.raw_model_output) : null))
          : null;
        if (clonedOutput != null) {
          generatorOutput = clonedOutput;
          generatorMatched = computeTextMatch(clonedOutput, originalText);
        }
      }

      // 评判对象：经过生成模型 = 第一步输出；直接评测模式有克隆快照时 = 快照本身，
      // 都没有才回退 case 错误轮次输出（original_text）
      const evaluatedOutput = (useGenerator || generatorOutput != null)
        ? (generatorOutput || '')
        : originalText;

      // 第一步完成后若用户已点停止：不再发起第二步评测，直接把该 case 标为跳过
      if (await isRunCancelled(runId)) {
        await query(
          `update jotl97ayswo1_evaluation_run_items
           set status = 'skipped', generator_output = $3, generator_matched = $4, retry_attempts = $5
           where run_id = $1 and case_db_id = $2`,
          [runId, item.id, generatorOutput, generatorMatched, genAttempts]
        );
        return;
      }

      // ── 第二步：Prompt + 评测模型，只评评判对象（输入仅作参考）──
      const judgeRetry = await runWithRetry(
        () => runEvaluation({
          model: input.model,
          systemPrompt: input.systemPrompt,
          messages: [{ role: 'user', content: buildJudgeInput(
            {
              messages,
              userPrompt: targetTurn.user_prompt || '',
              generatorOutput: evaluatedOutput,
              originalText,
              expectedBehavior: item.expected_behavior ? String(item.expected_behavior) : '',
              problemTypes: Array.isArray(item.problem_types) ? (item.problem_types as unknown[]).map(String) : [],
              severity: item.severity ? String(item.severity) : null,
              labelComment: item.label_comment ? String(item.label_comment) : null,
              note: targetTurn.note || '',
              generatorInputMessages: generatorMessages,
              useGenerator,
            },
            judgeVisibility,
            judgeMaxChars
          ) }],
          reasoningEffort: input.reasoningEffort || undefined,
          shouldAbort: cancelProbe,
        }),
        input.retryCount,
        onRetry
      );

      if (!judgeRetry.ok) {
        // 限流队列里被「停止运行」中止：算跳过，不算失败
        if (judgeRetry.error instanceof RunCancelledDuringQueueError) {
          await query(
            `update jotl97ayswo1_evaluation_run_items
             set status = 'skipped', generator_output = $3, generator_matched = $4, retry_attempts = $5
             where run_id = $1 and case_db_id = $2`,
            [runId, item.id, generatorOutput, generatorMatched, genAttempts + judgeRetry.attempts]
          );
          throttledRefresh.schedule();
          return;
        }
        const message = judgeRetry.error instanceof Error ? judgeRetry.error.message : 'Judge model API failed';
        await query(
          `update jotl97ayswo1_evaluation_run_items
           set status = 'failed', error_message = $3, retry_attempts = $4,
               generator_output = $5, raw_model_output = $5, predicted_label = $5, generator_matched = $6,
               judge_verdict = '!'
           where run_id = $1 and case_db_id = $2`,
          [runId, item.id, `第二步评测失败: ${message}`, genAttempts + judgeRetry.attempts, generatorOutput, generatorMatched]
        );
        throttledRefresh.schedule();
        return;
      }

      const judgeOutput = judgeRetry.value.rawModelOutput || '';
      const verdict = parseJudgeVerdict(judgeOutput);
      // 评判对象为空（生成模型没有输出 / case 没有原始回复）：没有可评的内容 = 无法评测（/），
      // 是「按评测标准无法评测」，不是运行失败。
      const noEvalTarget = !evaluatedOutput.trim();
      // 判定只认第二步评审，评审输出为空 / 解析不出判定码一律「! 运行失败」：
      // 评测没有跑通，是外部原因，不是评审对输出的结论。
      // 不再回退第一步文本比对——文本比对只是复读一致度，把它当判定会在没有评审
      // 结论时凭空造出 1 / 0（就是「没有评测输出却匹配第一轮输出」的问题）。
      // 第一步比对结果仍存进 generator_matched，仅作参考展示。
      const judged = !noEvalTarget && verdict.code !== null;
      let code: VerdictCode;
      if (judged) code = verdict.code as VerdictCode;
      else if (noEvalTarget) code = '/';
      else code = '!';
      const matched = codeToMatched(code);

      await query(
        `update jotl97ayswo1_evaluation_run_items
         set raw_model_output = $3,
             generator_output = $3,
             generator_matched = $4,
             judge_output = $5,
             judge_score = $6,
             judge_verdict = $7,
             predicted_label = $8,
             matched = $9,
             status = $10,
             latency_ms = $11,
             retry_attempts = $12
         where run_id = $1 and case_db_id = $2`,
        [
          runId,
          item.id,
          generatorOutput,
          generatorMatched,
          judgeOutput,
          verdict.score,
          code,
          generatorOutput,
          matched,
          judged ? 'completed' : 'parse_failed',
          generatorLatency + (judgeRetry.value.latencyMs || 0),
          genAttempts + judgeRetry.attempts,
        ]
      );
      throttledRefresh.schedule();
    });

    const cancelled = await isRunCancelled(runId);
    // 停止运行：剩余 pending 项标记为 skipped，不再计入失败的 case
    if (cancelled) {
      await query(
        `update jotl97ayswo1_evaluation_run_items
         set status = 'skipped'
         where run_id = $1 and status = 'pending'`,
        [runId]
      );
    }
    // 收尾结算前取消残留的节流刷新，确保最终数字只由这次全量重算决定
    throttledRefresh.cancel();
    const finalized = await refreshRunCounts(runId, cancelled ? 'cancelled' : 'completed');
    stopWatching();
    clearRunCancel(runId);
    return finalized;
  } catch (error) {
    throttledRefresh.cancel();
    stopWatching();
    clearRunCancel(runId);
    // 已请求停止时不覆盖 cancelled：停止不是失败
    const cancelRow = await queryOne<{ cancel_requested: boolean | null }>(
      'select cancel_requested from jotl97ayswo1_evaluation_runs where id = $1',
      [runId]
    );
    if (cancelRow?.cancel_requested === true) {
      await query(
        `update jotl97ayswo1_evaluation_run_items set status = 'skipped' where run_id = $1 and status = 'pending'`,
        [runId]
      );
      await refreshRunCounts(runId, 'cancelled');
      return null;
    }
    await query(
      `update jotl97ayswo1_evaluation_runs set status = 'failed', finished_at = now() where id = $1`,
      [runId]
    );
    throw error;
  }
}

export async function startEvaluationRun(input: RunInput) {
  const created = await createEvaluationRun(input);
  void processEvaluationRun(created.run.id, input, created.runnable).catch((error) => {
    console.error('[evaluation-run] background processing failed', error);
  });
  return created.run;
}

export async function executeEvaluationRun(input: RunInput) {
  const created = await createEvaluationRun(input);
  const updated = await processEvaluationRun(created.run.id, input, created.runnable);
  return updated || created.run;
}

export interface SingleCaseEvaluationInput {
  historySource?: {datasetId:string; generatorPromptId:string|null; sampleId:string};
  onGenerationAttempt?: GenerationObserver;
  /** 第二步评测模型（judge） */
  model: string;
  /** 第一步生成模型 */
  generatorModel: string;
  /** 第一步生成模型 system prompt（空 = zero-shot 不带 system prompt） */
  generatorSystemPrompt?: string | null;
  /** 生成模型可见字段开关（不传按默认：只给 messages + user_prompt） */
  generatorFieldVisibility?: GeneratorFieldVisibility | null;
  /** 评测模型输入可见字段开关（不传按默认：只给 messages + user_prompt 作参考，模型输出恒可见） */
  judgeFieldVisibility?: JudgeFieldVisibility | null;
  /** 评测模型输入长度上限（字符；不传/0 = 不限制） */
  judgeInputMaxChars?: number | null;
  /** 是否经过生成模型（false = 跳过第一步生成，直接评 case 错误轮次输出；不传默认 true） */
  useGenerator?: boolean | null;
  /**
   * 直接评测模式（useGenerator=false）预置的评判对象：追加评测克隆基准 run 的原始回复快照。
   * 有值时直接当第一步输出用（不再评 case 原文），为空/不传时回退评 original_text。
   */
  prefilledGeneratorOutput?: string | null;
  /** 与 prefilledGeneratorOutput 配套的文本比对结果（克隆时带过来的，仅参考展示） */
  prefilledGeneratorMatched?: boolean | null;
  /** 第二步评测模型 system prompt */
  systemPrompt: string;
  messages: ChatMessage[];
  userPrompt?: string;
  originalText: string;
  /** 期望输出（仅在可见性开关打开时提供给生成模型） */
  expectedBehavior?: string;
  /** 问题类型（仅在可见性开关打开时提供给生成模型） */
  problemTypes?: string[];
  /** 严重程度（仅在可见性开关打开时提供给生成模型） */
  severity?: string | null;
  /** 标注备注（仅在可见性开关打开时提供给生成模型） */
  labelComment?: string | null;
  /** 目标轮备注（仅在可见性开关打开时提供给生成模型） */
  note?: string | null;
  reasoningEffort?: ReasoningEffort | null;
  retryCount?: number;
}

export interface SingleCaseEvaluationResult {
  status: 'completed' | 'parse_failed' | 'failed';
  generatedText: string | null;
  generatorOutput: string | null;
  generatorMatched: boolean | null;
  judgeOutput: string | null;
  judgeScore: number | null;
  /** 五态判定码：1 没问题 / 0 有问题 / -1 无法判断 / / 无法评测 / ! 运行失败 */
  verdictCode: VerdictCode;
  /** 评审输出里解析出的原因/理由/说明 */
  judgeReason: string | null;
  /** 第二步评测模型收到的用户消息（输入） */
  judgeInput: string | null;
  matched: boolean | null;
  /** 判定来源：judge = 第二步评审结论；null = 没有评审结论（判定为「/ 无法评测」或「! 运行失败」）。
   *  第一步文本比对（generatorMatched）只作参考展示，从不作为判定来源。 */
  matchedBy: 'judge' | null;
  /** 判定为 `/` 时的原因（judge 评审判定 / no_eval_target 无可评对象） */
  unscorableReason: UnscorableReason | null;
  /** 判定为 `!` 时的原因（生成 / 评测模型调用失败 / 评审无输出 / 解析失败） */
  runFailedReason: RunFailedReason | null;
  rawModelOutput: string | null;
  errorMessage: string | null;
  latencyMs: number | null;
  retryAttempts: number;
}

// 临时单 case 评测（两步）：第一步生成、第二步评审，不写任何数据库记录。
// useGenerator=false 时跳过第一步，直接评 case 错误轮次输出（original_text）。
export async function runSingleCaseEvaluation(input: SingleCaseEvaluationInput): Promise<SingleCaseEvaluationResult> {
  const retryCount = Math.max(1, Math.min(5, input.retryCount ?? 1));
  const dialogueMessages: DialogueMessage[] = input.messages.map((m) => ({ role: m.role as DialogueMessage['role'], content: m.content }));
  const userPrompt = String(input.userPrompt || '');
  const fieldVisibility = normalizeGeneratorFieldVisibility(input.generatorFieldVisibility);
  const useGenerator = normalizeUseGenerator(input.useGenerator);

  // 生成模型输入严格按可见性开关构造（跳过生成时也构建，供「生成模型输入」参考块使用）
  const src = input.historySource;
  const config = fieldVisibility.historyConfig;
  const history = src && config && useGenerator ? renderHistory(await loadHistory(src.datasetId, src.generatorPromptId, input.generatorModel, config), src.sampleId, config) : '';
  const {messages: generatorMessages, system: finalSystem} = composeGenerator(input.generatorSystemPrompt,
    {
      messages: dialogueMessages,
      userPrompt,
      originalText: input.originalText,
      expectedBehavior: input.expectedBehavior,
      problemTypes: input.problemTypes,
      severity: input.severity,
      labelComment: input.labelComment,
      note: input.note,
    },
    fieldVisibility, history
  );

  // ── 第一步：生成（未选生成 Prompt = zero-shot；useGenerator=false 时跳过）──
  let generatorOutput: string | null = null;
  let generatorMatched: boolean | null = null;
  let genLatency = 0;
  let genAttempts = 0;

  if (input.prefilledGeneratorOutput != null) {
    // 预置复用（追加评测克隆基准 run 的生成结果 / 直接评测的原始回复快照）：
    // 有克隆结果就直接用，绝不重新调用生成模型——追加的模型只重新评测（产品确认口径），
    // 也保证重跑不会因生成调用失败把克隆结果抹掉（线上「原始回复缺失」的根因之一）。
    // 结算 UPDATE 会把 generatorOutput 写回 generator_output / raw_model_output / predicted_label，
    // 所以这里必须赋值而不是保持 null。
    generatorOutput = input.prefilledGeneratorOutput;
    generatorMatched = input.prefilledGeneratorMatched != null
      ? input.prefilledGeneratorMatched
      : (generatorOutput.trim() ? computeTextMatch(generatorOutput, input.originalText) : null);
  } else if (useGenerator) {
    // 开场白 case（无历史对话、无本轮用户输入）：模型 API 必然 400，直接落失败不再调用
    if (generatorMessages.length === 0) {
      return {
        status: 'failed', generatedText: null, generatorOutput: null, generatorMatched: null,
        judgeOutput: null, judgeScore: null, verdictCode: '!', judgeReason: null, judgeInput: null,
        matched: null, matchedBy: null, unscorableReason: null, runFailedReason: 'generator_api_failed', rawModelOutput: null,
        errorMessage: EMPTY_GENERATOR_INPUT_ERROR, latencyMs: null, retryAttempts: 0,
      };
    }
    const genRetry = await runWithRetry(
      () => runEvaluation({
        model: input.generatorModel,
        onGenerationAttempt: input.onGenerationAttempt,
        systemPrompt: finalSystem,
        messages: generatorMessages.filter((m) => m.role !== 'system'),
        reasoningEffort: input.reasoningEffort || undefined,
      }),
      retryCount
    );

    if (!genRetry.ok) {
      const message = genRetry.error instanceof Error ? genRetry.error.message : 'Model API failed';
      return {
        status: 'failed', generatedText: null, generatorOutput: null, generatorMatched: null,
        judgeOutput: null, judgeScore: null, verdictCode: '!', judgeReason: null, judgeInput: null,
        matched: null, matchedBy: null, unscorableReason: null, runFailedReason: 'generator_api_failed', rawModelOutput: null,
        errorMessage: `第一步生成失败: ${message}`, latencyMs: null, retryAttempts: genRetry.attempts,
      };
    }

    generatorOutput = genRetry.value.rawModelOutput || '';
    generatorMatched = generatorOutput.trim() ? computeTextMatch(generatorOutput, input.originalText) : null;
    genLatency = genRetry.value.latencyMs || 0;
    genAttempts = genRetry.attempts;
  }

  // 评判对象：有预置快照 = 快照本身（克隆来的生成结果 / 原始回复）；经过生成模型 = 第一步输出；
  // 都没有（直接评测且无快照）= case 错误轮次输出（original_text）
  const evaluatedOutput = (input.prefilledGeneratorOutput != null || useGenerator)
    ? (generatorOutput || '')
    : input.originalText;

  // ── 第二步：评审 ──
  const judgeInput = buildJudgeInput(
    {
      messages: dialogueMessages,
      userPrompt,
      generatorOutput: evaluatedOutput,
      originalText: input.originalText,
      expectedBehavior: input.expectedBehavior,
      problemTypes: input.problemTypes,
      severity: input.severity,
      labelComment: input.labelComment,
      note: input.note,
      generatorInputMessages: generatorMessages,
      useGenerator,
    },
    normalizeJudgeFieldVisibility(input.judgeFieldVisibility),
    normalizeJudgeInputMaxChars(input.judgeInputMaxChars)
  );
  const judgeRetry = await runWithRetry(
    () => runEvaluation({
      model: input.model,
      systemPrompt: input.systemPrompt,
      messages: [{ role: 'user', content: judgeInput }],
      reasoningEffort: input.reasoningEffort || undefined,
    }),
    retryCount
  );

  if (!judgeRetry.ok) {
    const message = judgeRetry.error instanceof Error ? judgeRetry.error.message : 'Model API failed';
    return {
      status: 'failed', generatedText: generatorOutput, generatorOutput, generatorMatched,
      judgeOutput: null, judgeScore: null, verdictCode: '!', judgeReason: null, judgeInput,
      matched: null, matchedBy: null, unscorableReason: null, runFailedReason: 'judge_api_failed',
      rawModelOutput: generatorOutput,
      errorMessage: `第二步评测失败: ${message}`, latencyMs: genLatency, retryAttempts: genAttempts + judgeRetry.attempts,
    };
  }

  const judgeOutput = judgeRetry.value.rawModelOutput || '';
  const verdict = parseJudgeVerdict(judgeOutput);
  // 评判对象为空 = 没有可评的内容 = 无法评测（/），不是运行失败
  const noEvalTarget = !evaluatedOutput.trim();
  // 与批量运行同一口径：判定只认第二步评审结论；评审无输出 / 解析不出判定码 = 运行失败（!），
  // 不回退第一步文本比对（generatorMatched 仅作参考展示）。
  const judged = !noEvalTarget && verdict.code !== null;
  let verdictCode: VerdictCode;
  if (judged) verdictCode = verdict.code as VerdictCode;
  else if (noEvalTarget) verdictCode = '/';
  else verdictCode = '!';
  const matched = codeToMatched(verdictCode);
  const matchedBy: 'judge' | null = judged ? 'judge' : null;
  // `/` / `!` 的原因与读侧 resolveItemAiVerdict 同一口径
  const unscorableReason: UnscorableReason | null = verdictCode === '/'
    ? (verdict.code === '/' ? 'judge' : 'no_eval_target')
    : null;
  const runFailedReason: RunFailedReason | null = verdictCode === '!'
    ? (!judgeOutput.trim() ? 'judge_empty_output' : 'parse_failed')
    : null;

  return {
    status: judged ? 'completed' : 'parse_failed',
    generatedText: generatorOutput,
    generatorOutput,
    generatorMatched,
    judgeOutput,
    judgeScore: verdict.score,
    verdictCode,
    judgeReason: verdict.reason,
    judgeInput,
    matched,
    matchedBy,
    unscorableReason,
    runFailedReason,
    rawModelOutput: generatorOutput,
    errorMessage: null,
    latencyMs: genLatency + (judgeRetry.value.latencyMs || 0),
    retryAttempts: genAttempts + judgeRetry.attempts,
  };
}

/**
 * 明细的评测上下文：判定「评判对象为空」需要知道本次运行是否经过生成模型。
 * `use_generator` 可以直接来自 SQL（列表 / 汇总接口 join runs 表带出），也可以由调用方显式传入。
 */
export type RunItemContext = { useGenerator?: boolean | null };

function rowUseGenerator(row: Record<string, unknown>, ctx?: RunItemContext): boolean {
  if (ctx && ctx.useGenerator !== undefined && ctx.useGenerator !== null) return ctx.useGenerator;
  if (row.use_generator === true || row.use_generator === false) return row.use_generator;
  if (row.generator_output !== null && row.generator_output !== undefined) return true;
  return normalizeUseGenerator(undefined);
}

/** 评判对象（被第二步评审的内容）是否为空：经过生成模型 = 生成输出；否则 = case 原始回复 */
function hasNoEvalTarget(row: Record<string, unknown>, ctx?: RunItemContext): boolean {
  const useGenerator = rowUseGenerator(row, ctx);
  if (useGenerator) {
    const gen = row.generator_output != null ? String(row.generator_output) : row.raw_model_output != null ? String(row.raw_model_output) : null;
    return gen === null ? false : !gen.trim();
  }
  const target = (row.target_turn || {}) as TargetTurn;
  const original = target.original_text != null ? String(target.original_text) : row.original_text != null ? String(row.original_text) : null;
  return original !== null && !original.trim();
}

/**
 * 一条明细的最终判定（`/` 与 `!` 的唯一口径，读接口 / 统计 / 展示共用）。
 *
 * 判定优先级：
 * 1. status = failed → `!` 运行失败，按 error_message 前缀区分生成 / 评测模型调用失败
 * 2. 当前解析器从 judge_output 解析出判定码 → 用它；`/` 即「评审判定无法评测」（原因 judge）
 * 3. 评判对象为空 → `/` 无法评测（原因 no_eval_target）：没有可评的内容，不是运行失败
 * 4. 评审没有任何输出 → `!` 运行失败（原因 judge_empty_output）：调用成功但模型没返回内容
 *    （历史 run 没保存 judge_output 但入库了 1 / 0 / -1 的，信任入库值）
 * 5. 评审有输出但当前解析器认不出 → 回退入库值；只有入库 1 / 0 / -1 才算评审的有效结论
 * 6. 仍然没有结论 → `!` 运行失败（原因 parse_failed）
 *
 * 判定只来自第二步评审：`judge_verdict` 和 `matched` 都是评审结论的存储形态。
 * 第一步的文本比对（generator_matched）只是复读一致度，从不参与判定。
 *
 * 「-1 无法判断」是评审模型给出的明确结论（信息不足）；「/ 无法评测」是按评测标准无法评测；
 * 「! 运行失败」是评测没有跑通（调用失败 / 无输出 / 解析失败）——三者性质不同，必须分开。
 */
// ── 重新运行（单个 / 批量失败项）──
// 历史教训：之前 rerun 路由在服务端 fetch 自己的 /api/runs/single-case-eval 和 /overwrite，
// 内部请求不带用户 cookie 必然 401，且 single-case-eval 按 sample_id 查 case 而传的是 UUID。
// 服务端自己调自己绕一圈 HTTP 没有任何好处，这里直接调评测函数并按正式跑批口径写库。

export type RerunOutcome = {
  itemId: string;
  caseId: string;
  /** 本次重跑产出了可落库的评测结果（含「运行失败 !」这种结果） */
  ran: boolean;
  /** 结果状态（ran=true 时有值） */
  status: 'completed' | 'failed' | 'parse_failed' | null;
  verdictCode: VerdictCode | null;
  /** 没跑起来时的原因（case 不存在 / 不可测 / 空生成输入等） */
  error: string | null;
};

/**
 * 重跑 run 里某一条明细：按 run 记录的模型 / Prompt 版本 / 可见性等配置重新评测该 case，
 * 并按 processEvaluationRun 同一口径写回 evaluation_run_items。
 * 不经过任何 HTTP 调用，调用方必须已完成鉴权。
 */
export async function rerunRunItem(runRow: Record<string, unknown>, item: Record<string, unknown>, forceRegenerate = false): Promise<RerunOutcome> {
  const runId = String(runRow.id);
  const itemId = String(item.id);
  const caseDbId = String(item.case_db_id);
  const caseSampleId = String(item.case_id);

  const fail = (error: string): RerunOutcome => ({ itemId, caseId: caseSampleId, ran: false, status: null, verdictCode: null, error });

  const promptId = String(runRow.prompt_id);
  const promptVersionId = runRow.prompt_version_id ? String(runRow.prompt_version_id) : null;
  const generatorPromptId = runRow.generator_prompt_id ? String(runRow.generator_prompt_id) : null;
  const generatorPromptVersionId = runRow.generator_prompt_version_id ? String(runRow.generator_prompt_version_id) : null;

  // 评测 Prompt：钉住版本优先，缺省回退单元最新草稿（与 single-case-eval 口径一致）
  let systemPrompt: string;
  if (promptVersionId) {
    const version = await queryOne<{ system_prompt: string | null }>(
      'select system_prompt from jotl97ayswo1_prompt_versions where id = $1 and prompt_id = $2',
      [promptVersionId, promptId]
    );
    if (!version) return fail(`Prompt 版本 not found: ${promptVersionId}`);
    systemPrompt = String(version.system_prompt || '');
  } else {
    const prompt = await queryOne<{ draft_system_prompt: string | null }>(
      'select draft_system_prompt from jotl97ayswo1_prompts where id = $1',
      [promptId]
    );
    if (!prompt) return fail('Prompt not found');
    systemPrompt = String(prompt.draft_system_prompt || '');
  }

  // 生成 Prompt（可选）：钉版本优先，缺省回退单元草稿
  let generatorSystemPrompt = '';
  if (generatorPromptId) {
    if (generatorPromptVersionId) {
      const gv = await queryOne<{ system_prompt: string | null }>(
        'select system_prompt from jotl97ayswo1_prompt_versions where id = $1 and prompt_id = $2',
        [generatorPromptVersionId, generatorPromptId]
      );
      if (!gv) return fail('生成 Prompt 版本 not found');
      generatorSystemPrompt = String(gv.system_prompt || '');
    } else {
      const gp = await queryOne<{ draft_system_prompt: string | null }>(
        'select draft_system_prompt from jotl97ayswo1_prompts where id = $1',
        [generatorPromptId]
      );
      if (!gp) return fail('生成 Prompt not found');
      generatorSystemPrompt = String(gp.draft_system_prompt || '');
    }
  }

  // 按 case_db_id 精确取 case（不用 sample_id：同一数据集可能有多版本 / 同名）
  const caseRow = await queryOne<{
    testable: boolean;
    messages: unknown;
    target_turn: unknown;
    problem_types: unknown;
    severity: unknown;
    label_comment: unknown;
    expected_behavior: unknown;
  }>(
    `select testable, messages, target_turn, problem_types, severity, label_comment, expected_behavior
     from jotl97ayswo1_cases where id = $1`,
    [caseDbId]
  );
  if (!caseRow) return fail('Case not found');
  if (caseRow.testable !== true) return fail('该 case 数据不完整，无法测试');

  const targetTurn = (caseRow.target_turn || {}) as TargetTurn;
  const messages = (caseRow.messages || []) as DialogueMessage[];
  const originalText = targetTurn.original_text || '';

  // 重跑前的预置结果快照：追加评测克隆来的生成结果（两步模式）或基准 run 的原始回复（直接评测模式）。
  // 必须先取出来传给 runSingleCaseEvaluation 复用，否则结算 UPDATE 会用 null 把它抹掉
  // （线上 bug：追加的模型 run 重跑后「原始回复缺失」）。有预置结果时重跑只重新评测，
  // 不重新生成——与追加时的「只评新模型」口径一致。
  const prefilled = await queryOne<{ generator_output: string | null; raw_model_output: string | null; generator_matched: boolean | null }>(
    `select generator_output, raw_model_output, generator_matched
     from jotl97ayswo1_evaluation_run_items where id = $1`,
    [itemId]
  );
  const prefilledGeneratorOutput = prefilled?.generator_output != null
    ? String(prefilled.generator_output)
    : (prefilled?.raw_model_output != null ? String(prefilled.raw_model_output) : null);
  const prefilledGeneratorMatched = prefilled?.generator_matched != null ? prefilled.generator_matched : null;
  if ((!forceRegenerate || !normalizeUseGenerator(runRow.use_generator)) && prefilledGeneratorOutput != null) {
    await query(`update jotl97ayswo1_evaluation_run_items set generation_snapshot = jsonb_set(generation_snapshot, '{reused}', 'true'::jsonb) where id = $1 and generation_snapshot is not null`, [itemId]);
  }

  // 先把明细标成 running：重跑期间前端刷新页面能看到「运行中」而不是旧结果，
  // 也让「运行所有失败 case」期间的进度统计（progress 接口）能算上它。
  await query(
    `update jotl97ayswo1_evaluation_run_items
     set status = 'running', error_message = null
     where id = $1`,
    [itemId]
  );

  let result: SingleCaseEvaluationResult;
  try {
    result = await runSingleCaseEvaluation({
      historySource: {datasetId:String(runRow.dataset_id), generatorPromptId, sampleId:caseSampleId},
      model: String(runRow.model),
      generatorModel: runRow.generator_model ? String(runRow.generator_model) : '',
      generatorSystemPrompt,
      generatorFieldVisibility: runRow.generator_field_visibility
        ? normalizeGeneratorFieldVisibility(runRow.generator_field_visibility)
        : null,
      judgeFieldVisibility: runRow.judge_field_visibility
        ? normalizeJudgeFieldVisibility(runRow.judge_field_visibility)
        : null,
      judgeInputMaxChars: normalizeJudgeInputMaxChars(runRow.judge_input_max_chars),
      useGenerator: normalizeUseGenerator(runRow.use_generator),
      systemPrompt,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      userPrompt: targetTurn.user_prompt || '',
      originalText,
      expectedBehavior: caseRow.expected_behavior ? String(caseRow.expected_behavior) : '',
      problemTypes: Array.isArray(caseRow.problem_types) ? (caseRow.problem_types as unknown[]).map(String) : [],
      severity: caseRow.severity ? String(caseRow.severity) : null,
      labelComment: caseRow.label_comment ? String(caseRow.label_comment) : null,
      note: targetTurn.note || '',
      reasoningEffort: (runRow.reasoning_effort as ReasoningEffort | null) ?? null,
      retryCount: Number(runRow.retry_count) || 1,
      // 预置复用：克隆来的生成结果（两步模式）/ 原始回复快照（直接评测模式）作为评判对象，
      // 重跑只重新评测不重新生成；为 null 时（本来就没有克隆数据）回退各模式的默认口径
      onGenerationAttempt: snapshotRecorder(
        { version: 1, sourceRunId: runId, sourceCaseId: caseDbId, attempts: [] },
        (snapshot) => persistGenerationSnapshot(runId, caseDbId, snapshot)
      ),
      prefilledGeneratorOutput: forceRegenerate && normalizeUseGenerator(runRow.use_generator) ? null : prefilledGeneratorOutput,
      prefilledGeneratorMatched: prefilledGeneratorMatched,
    });
  } catch (error) {
    // 评测过程中抛了未预期异常：不能让明细永远停在 running（那会变成又一个僵尸明细），
    // 落成 failed + 原因，再把异常交给调用方（单条接口返回 500，批量接口按条计入未跑起来）。
    const message = error instanceof Error ? error.message : String(error);
    await query(
      `update jotl97ayswo1_evaluation_run_items
       set status = 'failed', error_message = $2, judge_verdict = '!'
       where id = $1`,
      [itemId, `重新运行异常: ${message}`]
    );
    throw error;
  }

  // 写库口径与 processEvaluationRun 完全一致（判定码 / 状态 / 耗时 / 重试次数）
  // 注意：参数占位符必须从 $1 起连续编号且每个都在 SQL 中出现，否则 pg 报
  // "could not determine data type of parameter"（历史 bug：多传了一个未使用的 runId）。
  await query(
    `update jotl97ayswo1_evaluation_run_items
     set raw_model_output = $2,
         generator_output = $2,
         generator_matched = $3,
         judge_output = $4,
         judge_score = $5,
         judge_verdict = $6,
         predicted_label = $2,
         matched = $7,
         status = $8,
         latency_ms = $9,
         retry_attempts = $10,
         error_message = $11
     where id = $1`,
    [
      itemId,
      result.generatorOutput,
      result.generatorMatched,
      result.judgeOutput,
      result.judgeScore,
      result.verdictCode,
      result.matched,
      result.status,
      result.latencyMs != null ? Math.round(result.latencyMs) : null,
      result.retryAttempts,
      result.errorMessage,
    ]
  );

  return {
    itemId,
    caseId: caseSampleId,
    ran: true,
    status: result.status,
    verdictCode: result.verdictCode,
    error: result.errorMessage,
  };
}

/**
 * 查询 run 下所有「运行失败」的明细（状态 failed / parse_failed，即判定码 !）。
 * 注意：生成输入为空的开场白 case 也会落在这里，但它们重跑必然再失败（不是网络抖动）。
 * in-flight（pending / running / retrying）的明细不是失败，不能在这里被重跑。
 */
export async function listFailedRunItems(runId: string): Promise<Record<string, unknown>[]> {
  return queryRows<Record<string, unknown>>(
    `select i.id, i.case_db_id, i.case_id, i.status, i.error_message, i.judge_verdict
     from jotl97ayswo1_evaluation_run_items i
     where i.run_id = $1
       and i.status not in ('pending', 'running', 'retrying')
       and (i.status in ('failed', 'parse_failed') or i.judge_verdict = '!')
     order by i.created_at asc`,
    [runId]
  );
}

/** run 下的在途 / 排队明细数：判断「worker 还活着吗」用 */
async function countRunItemsByStatus(runId: string): Promise<{ inFlight: number; pending: number }> {
  const row = await queryOne<{ in_flight: number; pending: number }>(
    `select
       count(*) filter (where status in ('running', 'retrying'))::int as in_flight,
       count(*) filter (where status = 'pending')::int as pending
     from jotl97ayswo1_evaluation_run_items where run_id = $1`,
    [runId]
  );
  return { inFlight: Number(row?.in_flight || 0), pending: Number(row?.pending || 0) };
}

/**
 * 僵尸 run 判定：status = 'running'，但已经没有任何在途（running / retrying）明细。
 *
 * 为什么会有这种 run：processEvaluationRun 是 fire-and-forget 跑在 Node 进程内存里的，
 * dev server 重启 / 线上重新部署都会把它直接杀掉，try/catch 根本来不及写收尾状态。
 * 结果是 run 永远「运行中」、剩余 pending 明细永远不会被处理——用户既不能重跑（被 409 拦），
 * 也看不到任何进展。
 *
 * 活着的 worker 不会让 pending 明细闲置：并发槽位一旦空出来，下一毫秒就会把某条 pending
 * 标成 running。所以「0 条在途 + 还有 pending」持续 STALE_GRACE_MS 以上，就可以断定 worker 已死。
 * 这不是靠超时猜，而是靠「队列有活但没人干」这个确定性的不一致状态。
 */
const STALE_GRACE_MS = 30_000;

export type StaleRunCheck = {
  /** run 当前是否仍标记为 running */
  isRunning: boolean;
  /** 是否判定为僵尸 run（worker 已死，可以安全重跑） */
  isStale: boolean;
  inFlight: number;
  pending: number;
};

export async function checkStaleRun(runRow: Record<string, unknown>): Promise<StaleRunCheck> {
  const runId = String(runRow.id);
  const isRunning = runRow.status === 'running' || runRow.status === 'pending';
  const { inFlight, pending } = await countRunItemsByStatus(runId);
  if (!isRunning) return { isRunning, isStale: false, inFlight, pending };
  // 刚启动不久的 run 可能正在做首批 DB 写入（明细还没来得及标 running），给一段宽限期
  const startedMs = runRow.started_at ? new Date(String(runRow.started_at)).getTime() : 0;
  const ageMs = startedMs ? Date.now() - startedMs : Infinity;
  // 没有任何正在跑的明细，且（有 pending 未跑 或 因为插入失败导致压根没明细却被卡在 running）且超出宽限期，即为僵尸
  // 注意：如果一个 run 正常结束且完全没 case（虽然不太可能），它 status 不会是 running，上面的 !isRunning 已拦截。
  const isStale = inFlight === 0 && (pending > 0 || Number(runRow.total_cases || 0) > 0) && ageMs > STALE_GRACE_MS;
  return { isRunning, isStale, inFlight, pending };
}

/**
 * 把僵尸 run 收尾：剩余 pending 明细标 skipped（和「停止运行」后的语义一致——没执行就不是失败），
 * run 状态置 failed。收尾后 run 就可以被重跑（rerun / rerun-failed 不再被 409 拦）。
 * 幂等：只对 status 仍为 running 的 run 生效，worker 若恰好还活着并在收尾，这里不会覆盖它。
 */
export async function finalizeStaleRun(runId: string): Promise<void> {
  await query(
    `update jotl97ayswo1_evaluation_run_items set status = 'skipped'
     where run_id = $1 and status = 'pending'`,
    [runId]
  );
  await query(
    `update jotl97ayswo1_evaluation_runs
     set status = 'failed', finished_at = coalesce(finished_at, now())
     where id = $1 and status in ('running', 'pending')`,
    [runId]
  );
  await refreshRunCounts(runId);
}

export type ResolvedItemOutcome = {
  code: VerdictCode;
  matched: boolean | null;
  matchedBy: 'judge' | 'manual' | null;
  judgeVerdict: ReturnType<typeof parseJudgeVerdict> | null;
  judgeOutput: string | null;
  /** 判定为 `/` 时的原因（评审判定 / 无可评对象）；其他判定码为 null */
  unscorableReason: UnscorableReason | null;
  /** 判定为 `!` 时的原因；其他判定码为 null */
  runFailedReason: RunFailedReason | null;
};

function failureOutcome(
  row: Record<string, unknown>,
  reason: RunFailedReason,
  judgeVerdict: ReturnType<typeof parseJudgeVerdict> | null,
  judgeOutput: string | null
): ResolvedItemOutcome {
  return { code: '!', matched: null, matchedBy: null, judgeVerdict, judgeOutput, unscorableReason: null, runFailedReason: reason };
}

/** status = failed 的明细：按 error_message 前缀区分是生成模型还是评测模型调用失败 */
function failureReasonFromError(row: Record<string, unknown>): RunFailedReason {
  const message = row.error_message ? String(row.error_message) : '';
  return message.startsWith('第一步') ? 'generator_api_failed' : 'judge_api_failed';
}

export function resolveItemAiVerdict(row: Record<string, unknown>, ctx?: RunItemContext): ResolvedItemOutcome {
  const judgeOutput = row.judge_output != null ? String(row.judge_output) : null;
  const status = String(row.status || '');
  const judgeVerdict = judgeOutput ? parseJudgeVerdict(judgeOutput) : null;
  const stored = row.matched === null || row.matched === undefined ? null : row.matched === true;
  const storedCode = isVerdictCode(row.judge_verdict) ? row.judge_verdict : null;

  // 1) 调用失败：评测没有跑通 → `!`
  if (status === 'failed') return failureOutcome(row, failureReasonFromError(row), judgeVerdict, judgeOutput);

  // 2) 当前解析器能从评审输出里认出判定码（解析器升级后历史数据也按新口径显示）
  if (judgeVerdict && judgeVerdict.code !== null) {
    return {
      code: judgeVerdict.code,
      matched: codeToMatched(judgeVerdict.code),
      matchedBy: 'judge',
      judgeVerdict,
      judgeOutput,
      unscorableReason: judgeVerdict.code === '/' ? 'judge' : null,
      runFailedReason: null,
    };
  }

  // 3) 评判对象为空：没有可评的内容 → `/`（不是运行失败）
  if (hasNoEvalTarget(row, ctx)) {
    return { code: '/', matched: null, matchedBy: null, judgeVerdict, judgeOutput, unscorableReason: 'no_eval_target', runFailedReason: null };
  }

  // 4) 评审没有任何输出：调用成功但模型没返回内容 → `!`
  //    例外：历史 run 可能没有保存 judge_output 但入库了有效判定码（1 / 0 / -1），信任入库值
  if (!judgeOutput || !judgeOutput.trim()) {
    if (storedCode === '1' || storedCode === '0' || storedCode === '-1') {
      return { code: storedCode, matched: codeToMatched(storedCode), matchedBy: 'judge', judgeVerdict, judgeOutput, unscorableReason: null, runFailedReason: null };
    }
    if (stored !== null) {
      const fallbackCode = stored ? '1' : '0';
      return { code: fallbackCode, matched: stored, matchedBy: 'judge', judgeVerdict, judgeOutput, unscorableReason: null, runFailedReason: null };
    }
    return failureOutcome(row, 'judge_empty_output', judgeVerdict, judgeOutput);
  }

  // 5) 评审有输出但当前解析器认不出：只有入库值能说明是评审的**有效结论**时才回退它。
  //    入库 `/` 代表「当时也没解析出结论」——不算有效结论，继续往下按解析失败处理
  //    （解析器认不出 + 评判对象非空 = 评测没有跑通 → `!`）。
  if (storedCode === '1' || storedCode === '0' || storedCode === '-1') {
    return { code: storedCode, matched: codeToMatched(storedCode), matchedBy: 'judge', judgeVerdict, judgeOutput, unscorableReason: null, runFailedReason: null };
  }
  if (stored !== null) {
    const fallbackCode = stored ? '1' : '0';
    return { code: fallbackCode, matched: stored, matchedBy: 'judge', judgeVerdict, judgeOutput, unscorableReason: null, runFailedReason: null };
  }
  // 6) 评审有输出但解析不出判定码 → `!` 解析失败
  return failureOutcome(row, 'parse_failed', judgeVerdict, judgeOutput);
}

export function resolveItemVerdict(row: Record<string, unknown>, ctx?: RunItemContext): ResolvedItemOutcome {
  // ── 人工核验/纠偏结论优先 ──
  if (row.manual_verdict !== null && row.manual_verdict !== undefined) {
    const manualCode = coerceVerdictCode(row.manual_verdict);
    if (manualCode !== null) {
      const judgeOutput = row.judge_output != null ? String(row.judge_output) : null;
      return {
        code: manualCode,
        matched: codeToMatched(manualCode),
        matchedBy: 'manual',
        judgeVerdict: judgeOutput ? parseJudgeVerdict(judgeOutput) : null,
        judgeOutput,
        unscorableReason: null,
        runFailedReason: null,
      };
    }
  }
  return resolveItemAiVerdict(row, ctx);
}

/** 明细还在排队 / 执行中：没有任何结论，不能被判成 `! 运行失败`。传明细行或 status 字符串都行 */
export function isItemInFlight(rowOrStatus: { status?: unknown } | string): boolean {
  const status = typeof rowOrStatus === 'string' ? rowOrStatus : String(rowOrStatus.status ?? '');
  return status === 'pending' || status === 'running' || status === 'retrying';
}

export function mapRunItem(row: Record<string, unknown>, ctx?: RunItemContext): EvaluationRunItemRecord {
  const inFlight = isItemInFlight(row);
  // 人工核验优先：但 in-flight 的明细连评审都没跑，不可能有人工核验，直接跳过
  const { code, matched, matchedBy, judgeVerdict, judgeOutput, unscorableReason, runFailedReason } = inFlight
    ? { code: null, matched: null, matchedBy: null, judgeVerdict: null, judgeOutput: null, unscorableReason: null, runFailedReason: null }
    : resolveItemVerdict(row, ctx);
  const aiRes = inFlight ? null : resolveItemAiVerdict(row, ctx);
  return {
    id: String(row.id),
    runId: String(row.run_id),
    caseDbId: row.case_db_id ? String(row.case_db_id) : null,
    caseId: String(row.case_id),
    expectedLabel: row.expected_label ? String(row.expected_label) : null,
    rawModelOutput: row.raw_model_output ? String(row.raw_model_output) : null,
    generationSnapshot: (row.generation_snapshot as GenerationSnapshot | null) ?? null,
    generatorOutput: row.generator_output ? String(row.generator_output) : (row.raw_model_output ? String(row.raw_model_output) : null),
    generatorMatched: row.generator_matched === null || row.generator_matched === undefined ? null : row.generator_matched === true,
    judgeOutput,
    // 入库的 judge_score 是运行当时解析的；旧数据为 null 时用当前解析器从 judge_output 补出分数，
    // 这样历史记录的「score」也能显示（解析器升级不需要重跑）。
    judgeScore:
      row.judge_score === null || row.judge_score === undefined
        ? (judgeVerdict?.score ?? null)
        : Number(row.judge_score),
    // in-flight 明细没有判定码：返回 null 让前端渲染「待运行 / 运行中」，绝不能落成 `!`
    judgeVerdictCode: code ?? null,
    aiVerdictCode: aiRes ? aiRes.code : null,
    judgeReason: judgeVerdict ? judgeVerdict.reason : null,
    /** 判定为 `/` 时的原因（评审判定无法评测 / 无可评对象） */
    unscorableReason,
    /** 判定为 `!` 时的原因（生成 / 评测模型调用失败 / 评审无输出 / 解析失败） */
    runFailedReason,
    predictedLabel: row.predicted_label ? String(row.predicted_label) : null,
    matched,
    matchedBy,
    manualVerdictCode: row.manual_verdict !== null && row.manual_verdict !== undefined ? coerceVerdictCode(row.manual_verdict) : null,
    manualComment: row.manual_comment ? String(row.manual_comment) : null,
    status: row.status as EvaluationRunItemRecord['status'],
    latencyMs: row.latency_ms === null ? null : Number(row.latency_ms),
    errorMessage: row.error_message ? String(row.error_message) : null,
    retryAttempts: Number(row.retry_attempts || 0),
    createdAt: String(row.created_at),
  };
}

/**
 * 按当前解析口径统计一个 run 的判定分布（供读接口使用）。
 *
 * 为什么读接口要重算而不是直接用 runs 表里存的 matched_cases / accuracy：
 * 那些数字是运行当时用旧版 parseJudgeVerdict 写死的。解析器补了词表之后，
 * 历史记录的评审输出能被正确解析，但存量计数不会自己更新——重算才能让
 * 「结果汇总」和「运行详情」的历史数据与新的判定口径一致。
 *
 * 不变式：actualCases = matched + mismatched + undecided + unscorable + runFailed
 * （skipped 既不算判定，也不计入任何一个桶）。
 */
export function summarizeRunItems(rows: Record<string, unknown>[], ctx?: RunItemContext): {
  actualCases: number;
  matchedCases: number;
  mismatchedCases: number;
  /** 无法判断（-1）：评审跑通但信息不足，没有结论 */
  undecidedCases: number;
  /** 无法评测（/）：评审判定无法评测 + 无可评对象（按评测标准无法评测，不是失败） */
  unscorableCases: number;
  /** `/` 中评审模型明确判定「不可评测」的 case 数（正式结论） */
  judgeUnscorableCases: number;
  /** `/` 中评判对象为空（生成模型无输出 / case 无原始回复）的 case 数 */
  noEvalTargetCases: number;
  /** 运行失败（!）：模型调用失败 + 评审无输出 + 解析失败（评测没有跑通） */
  runFailedCases: number;
  /** `!` 中生成模型调用失败的 case 数 */
  generatorApiFailedCases: number;
  /** `!` 中评测模型调用失败的 case 数 */
  judgeApiFailedCases: number;
  /** `!` 中评审没有任何输出（调用成功但返回空内容）的 case 数 */
  judgeEmptyOutputCases: number;
  /** `!` 中评审有输出但解析不出判定码的 case 数（真正的「解析失败」） */
  parseFailedCases: number;
  /** `!` 的别名，兼容旧字段名：语义 = 生成 / 评测模型调用失败之和 */
  apiFailedCases: number;
  /** 停止运行后未执行的 case（status='skipped'）：既不算判定，也不算无法评测 / 运行失败 */
  skippedItems: number;
  accuracy: number | null;
  manualMatchedCases: number;
  manualMismatchedCases: number;
  manualAccuracy: number | null;
  /** 人工核验后通过率：已核验 case 用人工结论作最终判定，未核验沿用 AI 判定，再按 1/(1+0) 计算 */
  manualAdjustedPassRate: number | null;
  /** 参与人工核验后通过率计算的 case 数（分母 = 纠偏后判定为 1/0 的 case 数） */
  manualAdjustedDecisiveCases: number;
} {
  let matched = 0;
  let mismatched = 0;
  let manualMatched = 0;
  let manualMismatched = 0;
  let manualAdjustedMatched = 0;
  let manualAdjustedMismatched = 0;
  let undecided = 0;
  let judgeUnscorable = 0;
  let noEvalTarget = 0;
  let generatorApiFailed = 0;
  let judgeApiFailed = 0;
  let judgeEmptyOutput = 0;
  let parseFailed = 0;
  let skipped = 0;
  for (const row of rows) {
    const status = String(row.status || '');
    // 用户点了「停止运行」或者运行中/待执行/重试中：该 case 还没有结果，不能计入任何判定桶，
    // 否则运行中的运行详情会被一堆假的运行失败污染，还会误报「没有评审结论」。
    if (isItemInFlight(status) || status === 'skipped') {
      skipped += 1;
      continue;
    }
    const aiRes = resolveItemAiVerdict(row, ctx);
    if (aiRes.code === '1') matched += 1;
    else if (aiRes.code === '0') mismatched += 1;
    else if (aiRes.code === '-1') undecided += 1; // -1 无法判断 → 不参与通过率分母
    else if (aiRes.code === '/') {
      // '/' 无法评测：按原因拆桶（评审判定 / 无可评对象）
      if (aiRes.unscorableReason === 'judge') judgeUnscorable += 1;
      else noEvalTarget += 1;
    } else {
      // '!' 运行失败：按原因拆桶（生成失败 / 评测失败 / 评审无输出 / 解析失败）
      if (aiRes.runFailedReason === 'generator_api_failed') generatorApiFailed += 1;
      else if (aiRes.runFailedReason === 'judge_api_failed') judgeApiFailed += 1;
      else if (aiRes.runFailedReason === 'judge_empty_output') judgeEmptyOutput += 1;
      else parseFailed += 1;
    }

    // 评测模型的判定准确率（对比 AI 判定与人工核验判定）
    if (row.manual_verdict !== null && row.manual_verdict !== undefined) {
      const manualCode = coerceVerdictCode(row.manual_verdict);
      if (manualCode !== null) {
        if (manualCode === aiRes.code) {
          manualMatched += 1;
        } else {
          manualMismatched += 1;
        }
      }
    }

    // 人工核验后通过率：已核验 case 用人工结论纠偏 AI 判定，未核验沿用 AI 判定。
    // 只有纠偏后的最终判定落在 1/0 才计入分母，与「通过率」口径一致（-1、/、! 不参与）。
    const finalCode =
      row.manual_verdict !== null && row.manual_verdict !== undefined
        ? coerceVerdictCode(row.manual_verdict)
        : aiRes.code;
    if (finalCode === '1') manualAdjustedMatched += 1;
    else if (finalCode === '0') manualAdjustedMismatched += 1;
  }
  const decisive = matched + mismatched;
  const manualDecisive = manualMatched + manualMismatched;
  const unscorable = judgeUnscorable + noEvalTarget;
  const generatorApiFailedFinal = generatorApiFailed;
  const judgeApiFailedFinal = judgeApiFailed;
  const runFailed = generatorApiFailedFinal + judgeApiFailedFinal + judgeEmptyOutput + parseFailed;

  return {
    actualCases: matched + mismatched + undecided + unscorable + runFailed,
    matchedCases: matched,
    mismatchedCases: mismatched,
    undecidedCases: undecided,
    unscorableCases: unscorable,
    judgeUnscorableCases: judgeUnscorable,
    noEvalTargetCases: noEvalTarget,
    runFailedCases: runFailed,
    generatorApiFailedCases: generatorApiFailedFinal,
    judgeApiFailedCases: judgeApiFailedFinal,
    judgeEmptyOutputCases: judgeEmptyOutput,
    parseFailedCases: parseFailed,
    apiFailedCases: generatorApiFailedFinal + judgeApiFailedFinal,
    skippedItems: skipped,
    accuracy: decisive > 0 ? matched / decisive : null,
    manualMatchedCases: manualMatched,
    manualMismatchedCases: manualMismatched,
    manualAccuracy: manualDecisive > 0 ? manualMatched / manualDecisive : null,
    manualAdjustedPassRate:
      manualAdjustedMatched + manualAdjustedMismatched > 0
        ? manualAdjustedMatched / (manualAdjustedMatched + manualAdjustedMismatched)
        : null,
    manualAdjustedDecisiveCases: manualAdjustedMatched + manualAdjustedMismatched,
  };
}

export { toRunRecord };
