import crypto from 'node:crypto';
import { queryOne, queryRows, query } from './db';
import { runEvaluation, type ChatMessage, type ReasoningEffort } from './model-gateway';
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

export async function createOrReusePromptVersion(input: {
  promptId: string;
  systemPrompt: string;
  versionName?: string;
  note?: string;
  versionType: 'manual' | 'run_snapshot';
}) {
  const contentHash = hashPrompt(input.systemPrompt);
  const existing = await queryOne<{ id: string }>(
    'select id from jotl97ayswo1_prompt_versions where prompt_id = $1 and content_hash = $2',
    [input.promptId, contentHash]
  );
  if (existing) return existing.id;

  const version = await queryOne<{ id: string }>(
    `insert into jotl97ayswo1_prompt_versions (prompt_id, version_name, system_prompt, note, version_type, content_hash)
     values ($1, $2, $3, $4, $5, $6)
     returning id`,
    [
      input.promptId,
      input.versionName || `${input.versionType === 'manual' ? 'v' : 'run-snapshot'}-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}`,
      input.systemPrompt,
      input.note || null,
      input.versionType,
      contentHash,
    ]
  );

  if (!version) throw new Error('Failed to create prompt version');
  return version.id;
}

export async function runWithRetry<T>(task: () => Promise<T>, retryCount: number, onRetry?: (attempt: number) => Promise<void>) {
  let attempts = 0;
  let lastError: unknown;
  while (attempts <= retryCount) {
    try {
      return { ok: true as const, value: await task(), attempts };
    } catch (error) {
      lastError = error;
      attempts += 1;
      if (attempts > retryCount) break;
      if (onRetry) await onRetry(attempts);
    }
  }
  return { ok: false as const, error: lastError, attempts: Math.max(0, attempts - 1) };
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

function toRunRecord(row: Record<string, unknown>): EvaluationRunRecord {
  return {
    id: String(row.id),
    promptId: String(row.prompt_id),
    promptVersionId: row.prompt_version_id ? String(row.prompt_version_id) : null,
    matrixBatchId: row.matrix_batch_id ? String(row.matrix_batch_id) : null,
    datasetId: String(row.dataset_id),
    model: String(row.model),
    generatorModel: row.generator_model ? String(row.generator_model) : null,
    generatorPromptId: row.generator_prompt_id ? String(row.generator_prompt_id) : null,
    generatorFieldVisibility: normalizeGeneratorFieldVisibility(row.generator_field_visibility),
    judgeFieldVisibility: normalizeJudgeFieldVisibility(row.judge_field_visibility),
    judgeInputMaxChars: normalizeJudgeInputMaxChars(row.judge_input_max_chars),
    useGenerator: normalizeUseGenerator(row.use_generator),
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
    parseFailedCases: Number(row.parse_failed_cases),
    apiFailedCases: Number(row.api_failed_cases),
    skippedCases: Number(row.skipped_cases),
    accuracy: row.accuracy === null ? null : Number(row.accuracy),
    skippedSummary: (row.skipped_summary as Record<string, number>) || {},
    startedAt: String(row.started_at),
    finishedAt: row.finished_at ? String(row.finished_at) : null,
  };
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
  runScope: RunScope;
  caseIds?: string[];
  filters?: { status?: string; severity?: string; search?: string; problemType?: string };
  concurrency: number;
  retryCount: number;
  reasoningEffort?: ReasoningEffort | null;
};

// ── 两步评测：第一步生成 + 第二步评审 ──
// 评审 Prompt 模板见 lib/prompt-templates.ts（JUDGE_PROMPT_TEMPLATE，与迁移种子一致）。

/** 第一步生成模型 system prompt 取值：选了 Prompt 用其内容，没选 = zero-shot（空，不带 system 消息） */
function resolveGeneratorSystemPrompt(input: Pick<RunInput, 'generatorSystemPrompt'>): string {
  return String(input.generatorSystemPrompt || '').trim();
}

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
 * - messages / userPrompt：可见时作为对话历史与本轮用户输入（核心生成输入）
 * - originalText / expectedBehavior / problemTypes / severity / labelComment / note：
 *   默认隐藏（防泄漏）；打开开关才以「case 参考信息」块附在末尾用户消息里
 */
export function buildGeneratorMessages(content: GeneratorCaseContent, visibility: GeneratorFieldVisibility): ChatMessage[] {
  const chat: ChatMessage[] = [];
  if (visibility.messages) {
    for (const m of content.messages) chat.push({ role: m.role, content: m.content });
  }

  const userParts: string[] = [];
  const prompt = String(content.userPrompt || '').trim();
  if (visibility.userPrompt && prompt) userParts.push(prompt);

  const refs: string[] = [];
  const text = (value: string | null | undefined) => String(value || '').trim();
  if (visibility.originalText && text(content.originalText)) refs.push(`【当前错的输出】\n${text(content.originalText)}`);
  if (visibility.expectedBehavior && text(content.expectedBehavior)) refs.push(`【期望输出】\n${text(content.expectedBehavior)}`);
  if (visibility.problemTypes && content.problemTypes && content.problemTypes.length > 0) refs.push(`【问题类型】\n${content.problemTypes.join('、')}`);
  if (visibility.severity && text(content.severity)) refs.push(`【严重程度】\n${text(content.severity)}`);
  if (visibility.labelComment && text(content.labelComment)) refs.push(`【标注备注】\n${text(content.labelComment)}`);
  if (visibility.note && text(content.note)) refs.push(`【轮次备注】\n${text(content.note)}`);
  if (refs.length > 0) {
    userParts.push(`（以下 case 参考信息，仅按可见性开关提供）\n${refs.join('\n')}`);
  }

  if (userParts.length > 0) chat.push({ role: 'user', content: userParts.join('\n\n') });
  return chat;
}

/**
 * 校验评测模型可见性开关：messages / userPrompt 至少开一个，否则参考输入为空，
 * 评审只能盲评输出（提示用户开一个；模型输出本身恒可见不受影响）。
 * 经过生成模型（useGenerator=true）时「生成模型输出」必须开启——它就是唯一评判对象。
 */
export function validateJudgeFieldVisibility(visibility: JudgeFieldVisibility, useGenerator: boolean = DEFAULT_USE_GENERATOR): string | null {
  if (!visibility.messages && !visibility.userPrompt) {
    return '评测模型可见内容配置无效：「历史对话」「用户输入」至少开启一个';
  }
  if (useGenerator && !visibility.generatorOutput) {
    return '评测模型可见内容配置无效：「生成模型输出」是唯一评判对象，经过生成模型时必须开启';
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
 * 从第二步评审输出里尽力解析结论：score / pass / reason（原因·理由·说明）。
 * 支：JSON（{"score": N, "pass": true/false, "reason": "…"}）/ 关键词（通过·不通过、正确·错误、goodcase·badcase、命中·不命中 等，兼容新旧术语）。
 * 注意：否定词必须先于肯定词匹配（如「未通过」含「通过」、「不命中」含「命中」）。
 */
export function parseJudgeVerdict(output: string): { score: number | null; pass: boolean | null; reason: string | null } {
  const text = String(output || '');
  // 优先找包含判定字段的扁平 JSON；非贪婪 \{...\} 会截断嵌套对象，故先按字段定位
  const verdictJson = text.match(/\{[^{}]*"?(?:score|pass|passed|verdict|result)"?[^{}]*\}/i);
  const jsonMatch = verdictJson || text.match(/\{[\s\S]*?\}/);
  if (jsonMatch) {
    try {
      const obj = JSON.parse(jsonMatch[0]) as Record<string, unknown>;
      let score: number | null = null;
      if (typeof obj.score === 'number' && Number.isFinite(obj.score)) score = obj.score;
      else if (typeof obj.score === 'string' && obj.score.trim() && !Number.isNaN(Number(obj.score))) score = Number(obj.score);
      let pass: boolean | null = null;
      const coerceBoolish = (v: unknown): boolean | null => {
        if (typeof v === 'boolean') return v;
        if (typeof v === 'string') {
          const s = v.trim().toLowerCase();
          if (['true', 'pass', 'passed', 'ok', 'good', 'goodcase', '通过', '合格', '命中', '正确'].includes(s)) return true;
          if (['false', 'fail', 'failed', 'bad', 'badcase', '不通过', '不合格', '不命中', '不正确', '错误'].includes(s)) return false;
        }
        return null;
      };
      pass = coerceBoolish(obj.pass) ?? coerceBoolish(obj.passed) ?? coerceBoolish(obj.result);
      if (pass === null && typeof obj.verdict === 'string') {
        const v = obj.verdict.trim().toLowerCase();
        if (['pass', 'passed', 'ok', 'good', '通过', '合格', '正确', '命中'].includes(v)) pass = true;
        else if (['fail', 'failed', 'bad', '不通过', '不合格', '错误', '不命中', '不正确'].includes(v)) pass = false;
      }
      if (pass === null && score !== null) pass = score >= 6;
      return { score, pass, reason: extractReasonFromObject(obj) ?? extractReasonFromText(text) };
    } catch {
      // JSON 不完整则回退关键词
    }
  }
  const reason = extractReasonFromText(text);
  // 否定词在前（「未通过」含「通过」、「不命中」含「命中」，顺序不能反）
  if (/不通过|没通过|未通过|不合格|不命中|不正确|错误|不符合|bad[\s_-]*case|fail(ed)?\b/i.test(text)) return { score: null, pass: false, reason };
  if (/通过|合格|命中|正确|符合|good[\s_-]*case|pass(ed)?\b/i.test(text)) return { score: null, pass: true, reason };
  return { score: null, pass: null, reason };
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

async function refreshRunCounts(runId: string, finalStatus?: 'completed' | 'failed') {
  const counts = await queryOne<Record<string, unknown>>(
    `select
       count(*) filter (where matched is true and status = 'completed')::int as matched_cases,
       count(*) filter (where matched is false and status = 'completed')::int as mismatched_cases,
       count(*) filter (where status = 'parse_failed')::int as parse_failed_cases,
       count(*) filter (where status = 'failed')::int as api_failed_cases
     from jotl97ayswo1_evaluation_run_items where run_id = $1`,
    [runId]
  );

  const matched = Number(counts?.matched_cases || 0);
  const mismatched = Number(counts?.mismatched_cases || 0);
  const decisiveCases = matched + mismatched;
  const accuracy = decisiveCases > 0 ? matched / decisiveCases : null;

  const updated = await queryOne<Record<string, unknown>>(
    `update jotl97ayswo1_evaluation_runs set
      status = coalesce($8, status),
      actual_run_cases = $2,
      matched_cases = $3,
      mismatched_cases = $4,
      parse_failed_cases = $5,
      api_failed_cases = $6,
      accuracy = $7,
      finished_at = case when $8 is not null then now() else finished_at end
     where id = $1 returning *`,
    [runId, decisiveCases, matched, mismatched, Number(counts?.parse_failed_cases || 0), Number(counts?.api_failed_cases || 0), accuracy, finalStatus || null]
  );

  return updated ? toRunRecord(updated) : null;
}

export async function createEvaluationRun(input: RunInput) {
  const promptVersionId = input.promptVersionId || null;
  const fieldVisibility = normalizeGeneratorFieldVisibility(input.generatorFieldVisibility);
  const judgeVisibility = normalizeJudgeFieldVisibility(input.judgeFieldVisibility);
  const judgeMaxChars = normalizeJudgeInputMaxChars(input.judgeInputMaxChars);
  const useGenerator = normalizeUseGenerator(input.useGenerator);
  const { allCases, runnable } = await getRunnableCases(input);
  const skippedSummary = summarizeSkipped(allCases.map((item) => ({ status: String(item.status), testable: item.testable === true })));
  const run = await queryOne<Record<string, unknown>>(
    `insert into jotl97ayswo1_evaluation_runs
     (prompt_id, prompt_version_id, matrix_batch_id, dataset_id, model, generator_model, generator_prompt_id, generator_field_visibility, judge_field_visibility, judge_input_max_chars, use_generator, run_scope, concurrency, retry_count, reasoning_effort, status, total_cases, testable_cases, actual_run_cases, skipped_cases, skipped_summary)
     values ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::jsonb,$10,$11,$12,$13,$14,$15,'running',$16,$17,$18,$19,$20::jsonb)
     returning *`,
    [input.promptId, promptVersionId, input.matrixBatchId || null, input.datasetId, input.model, input.generatorModel || null, input.generatorPromptId || null, JSON.stringify(fieldVisibility), JSON.stringify(judgeVisibility), judgeMaxChars, useGenerator, input.runScope, input.concurrency, input.retryCount, input.reasoningEffort || null, allCases.length, allCases.filter((item) => item.testable === true).length, runnable.length, allCases.length - runnable.length, JSON.stringify(skippedSummary)]
  );
  if (!run) throw new Error('Failed to create evaluation run');

  const runId = String(run.id);
  for (const item of runnable) {
    // 从 target_turn 提取 original_text 作为参考文本存入 expected_label
    const targetTurn = (item.target_turn || {}) as TargetTurn;
    const originalText = targetTurn.original_text || '';
    await query(
      `insert into jotl97ayswo1_evaluation_run_items
       (run_id, case_db_id, case_id, expected_label, status, retry_attempts)
       values ($1,$2,$3,$4,'pending',0)`,
      [runId, item.id, item.sample_id, originalText]
    );
  }

  return { run: toRunRecord(run), runnable };
}

export async function processEvaluationRun(runId: string, input: RunInput, runnable: Record<string, unknown>[]) {
  const fieldVisibility = normalizeGeneratorFieldVisibility(input.generatorFieldVisibility);
  const judgeVisibility = normalizeJudgeFieldVisibility(input.judgeFieldVisibility);
  const judgeMaxChars = normalizeJudgeInputMaxChars(input.judgeInputMaxChars);
  const useGenerator = normalizeUseGenerator(input.useGenerator);
  try {
    await mapWithConcurrency(runnable, input.concurrency, async (item) => {
      const targetTurn = (item.target_turn || {}) as TargetTurn;
      const originalText = targetTurn.original_text || '';
      const messages = (item.messages || []) as DialogueMessage[];
      // 生成模型输入严格按可见性开关构造（默认不含 original_text / expected_behavior 等敏感字段）
      const generatorMessages = buildGeneratorMessages(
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
        fieldVisibility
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

      // ── 第一步：生成模型跑 case（useGenerator=false 时跳过，直接评 case 错误轮次输出）──
      let generatorOutput: string | null = null;
      let generatorLatency = 0;
      let generatorMatched: boolean | null = null;
      let genAttempts = 0;

      if (useGenerator) {
        const genRetry = await runWithRetry(
          () => runEvaluation({
            model: input.generatorModel,
            systemPrompt: resolveGeneratorSystemPrompt(input),
            messages: generatorMessages,
            reasoningEffort: input.reasoningEffort || undefined,
          }),
          input.retryCount,
          onRetry
        );

        if (!genRetry.ok) {
          const message = genRetry.error instanceof Error ? genRetry.error.message : 'Generator model API failed';
          await query(
            `update jotl97ayswo1_evaluation_run_items
             set status = 'failed', error_message = $3, retry_attempts = $4
             where run_id = $1 and case_db_id = $2`,
            [runId, item.id, `第一步生成失败: ${message}`, genRetry.attempts]
          );
          await refreshRunCounts(runId);
          return;
        }

        generatorOutput = genRetry.value.rawModelOutput || '';
        generatorLatency = genRetry.value.latencyMs || 0;
        genAttempts = genRetry.attempts;
        generatorMatched = generatorOutput.trim() ? computeTextMatch(generatorOutput, originalText) : null;
      }

      // 评判对象：经过生成模型 = 第一步输出；否则 = case 错误轮次输出（original_text）
      const evaluatedOutput = useGenerator ? (generatorOutput || '') : originalText;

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
        }),
        input.retryCount,
        onRetry
      );

      if (!judgeRetry.ok) {
        const message = judgeRetry.error instanceof Error ? judgeRetry.error.message : 'Judge model API failed';
        await query(
          `update jotl97ayswo1_evaluation_run_items
           set status = 'failed', error_message = $3, retry_attempts = $4,
               generator_output = $5, raw_model_output = $5, predicted_label = $5, generator_matched = $6
           where run_id = $1 and case_db_id = $2`,
          [runId, item.id, `第二步评测失败: ${message}`, genAttempts + judgeRetry.attempts, generatorOutput, generatorMatched]
        );
        await refreshRunCounts(runId);
        return;
      }

      const judgeOutput = judgeRetry.value.rawModelOutput || '';
      const verdict = parseJudgeVerdict(judgeOutput);
      const isParseFailed = !evaluatedOutput.trim();
      // 最终判定：优先第二步评审结论，未判定时回退第一步文本匹配（不经过生成模型时无文本比回退，只取评审结论）
      const matched = verdict.pass ?? generatorMatched;

      await query(
        `update jotl97ayswo1_evaluation_run_items
         set raw_model_output = $3,
             generator_output = $3,
             generator_matched = $4,
             judge_output = $5,
             judge_score = $6,
             predicted_label = $7,
             matched = $8,
             status = $9,
             latency_ms = $10,
             retry_attempts = $11
         where run_id = $1 and case_db_id = $2`,
        [
          runId,
          item.id,
          generatorOutput,
          generatorMatched,
          judgeOutput,
          verdict.score,
          generatorOutput,
          matched,
          isParseFailed ? 'parse_failed' : 'completed',
          generatorLatency + (judgeRetry.value.latencyMs || 0),
          genAttempts + judgeRetry.attempts,
        ]
      );
      await refreshRunCounts(runId);
    });

    return await refreshRunCounts(runId, 'completed');
  } catch (error) {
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
  /** 评审输出里解析出的原因/理由/说明 */
  judgeReason: string | null;
  /** 第二步评测模型收到的用户消息（输入） */
  judgeInput: string | null;
  matched: boolean | null;
  /** 判定来源：judge = 第二步评审结论；text_match = 评审未给出结论，回退与 original_text 的文本精确匹配 */
  matchedBy: 'judge' | 'text_match' | null;
  rawModelOutput: string | null;
  errorMessage: string | null;
  latencyMs: number | null;
  retryAttempts: number;
}

// 临时单 case 评测（两步）：第一步生成、第二步评审，不写任何数据库记录。
// useGenerator=false 时跳过第一步，直接评 case 错误轮次输出（original_text）。
export async function runSingleCaseEvaluation(input: SingleCaseEvaluationInput): Promise<SingleCaseEvaluationResult> {
  const retryCount = Math.max(0, Math.min(2, input.retryCount ?? 1));
  const dialogueMessages: DialogueMessage[] = input.messages.map((m) => ({ role: m.role as DialogueMessage['role'], content: m.content }));
  const userPrompt = String(input.userPrompt || '');
  const fieldVisibility = normalizeGeneratorFieldVisibility(input.generatorFieldVisibility);
  const useGenerator = normalizeUseGenerator(input.useGenerator);

  // 生成模型输入严格按可见性开关构造（跳过生成时也构建，供「生成模型输入」参考块使用）
  const generatorMessages = buildGeneratorMessages(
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
    fieldVisibility
  );

  // ── 第一步：生成（未选生成 Prompt = zero-shot；useGenerator=false 时跳过）──
  let generatorOutput: string | null = null;
  let generatorMatched: boolean | null = null;
  let genLatency = 0;
  let genAttempts = 0;

  if (useGenerator) {
    const genRetry = await runWithRetry(
      () => runEvaluation({
        model: input.generatorModel,
        systemPrompt: resolveGeneratorSystemPrompt(input),
        messages: generatorMessages,
        reasoningEffort: input.reasoningEffort || undefined,
      }),
      retryCount
    );

    if (!genRetry.ok) {
      const message = genRetry.error instanceof Error ? genRetry.error.message : 'Model API failed';
      return {
        status: 'failed', generatedText: null, generatorOutput: null, generatorMatched: null,
        judgeOutput: null, judgeScore: null, judgeReason: null, judgeInput: null,
        matched: null, matchedBy: null, rawModelOutput: null,
        errorMessage: `第一步生成失败: ${message}`, latencyMs: null, retryAttempts: genRetry.attempts,
      };
    }

    generatorOutput = genRetry.value.rawModelOutput || '';
    generatorMatched = generatorOutput.trim() ? computeTextMatch(generatorOutput, input.originalText) : null;
    genLatency = genRetry.value.latencyMs || 0;
    genAttempts = genRetry.attempts;
  }

  // 评判对象：经过生成模型 = 第一步输出；否则 = case 错误轮次输出（original_text）
  const evaluatedOutput = useGenerator ? (generatorOutput || '') : input.originalText;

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
      judgeOutput: null, judgeScore: null, judgeReason: null, judgeInput,
      matched: generatorMatched, matchedBy: generatorMatched === null ? null : 'text_match',
      rawModelOutput: generatorOutput,
      errorMessage: `第二步评测失败: ${message}`, latencyMs: genLatency, retryAttempts: genAttempts + judgeRetry.attempts,
    };
  }

  const judgeOutput = judgeRetry.value.rawModelOutput || '';
  const verdict = parseJudgeVerdict(judgeOutput);
  const isParseFailed = !evaluatedOutput.trim();
  // 最终判定：优先第二步评审结论，未判定时回退第一步文本匹配（不经过生成模型时只取评审结论）
  const matched = verdict.pass ?? generatorMatched;
  const matchedBy: 'judge' | 'text_match' | null = matched === null ? null : verdict.pass !== null ? 'judge' : 'text_match';

  return {
    status: isParseFailed ? 'parse_failed' : 'completed',
    generatedText: generatorOutput,
    generatorOutput,
    generatorMatched,
    judgeOutput,
    judgeScore: verdict.score,
    judgeReason: verdict.reason,
    judgeInput,
    matched,
    matchedBy,
    rawModelOutput: generatorOutput,
    errorMessage: null,
    latencyMs: genLatency + (judgeRetry.value.latencyMs || 0),
    retryAttempts: genAttempts + judgeRetry.attempts,
  };
}

export function mapRunItem(row: Record<string, unknown>): EvaluationRunItemRecord {
  const judgeOutput = row.judge_output ? String(row.judge_output) : null;
  const matched = row.matched === null ? null : row.matched === true;
  const judgeVerdict = judgeOutput ? parseJudgeVerdict(judgeOutput) : null;
  // 判定来源：第二步评审给出 pass/fail 结论 → judge；评审未给出结论（prompt 没让模型输出判定）→ 回退文本精确匹配
  let matchedBy: 'judge' | 'text_match' | null = null;
  if (matched !== null) {
    matchedBy = judgeVerdict && judgeVerdict.pass !== null ? 'judge' : 'text_match';
  }
  return {
    id: String(row.id),
    runId: String(row.run_id),
    caseDbId: row.case_db_id ? String(row.case_db_id) : null,
    caseId: String(row.case_id),
    expectedLabel: row.expected_label ? String(row.expected_label) : null,
    rawModelOutput: row.raw_model_output ? String(row.raw_model_output) : null,
    generatorOutput: row.generator_output ? String(row.generator_output) : (row.raw_model_output ? String(row.raw_model_output) : null),
    generatorMatched: row.generator_matched === null || row.generator_matched === undefined ? null : row.generator_matched === true,
    judgeOutput,
    judgeScore: row.judge_score === null || row.judge_score === undefined ? null : Number(row.judge_score),
    judgeReason: judgeVerdict ? judgeVerdict.reason : null,
    predictedLabel: row.predicted_label ? String(row.predicted_label) : null,
    matched,
    matchedBy,
    status: row.status as EvaluationRunItemRecord['status'],
    latencyMs: row.latency_ms === null ? null : Number(row.latency_ms),
    errorMessage: row.error_message ? String(row.error_message) : null,
    retryAttempts: Number(row.retry_attempts || 0),
    createdAt: String(row.created_at),
  };
}

export { toRunRecord };
