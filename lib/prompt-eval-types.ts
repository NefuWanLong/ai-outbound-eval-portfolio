import type { ReasoningEffort } from './model-gateway';
import type { RunFailedReason, UnscorableReason, VerdictCode } from './verdict';

export type PromptVersionType = 'manual' | 'run_snapshot';
export type CaseStatus = 'ready' | 'missing_json' | 'missing_label' | 'invalid_json' | 'invalid_label' | 'duplicate_pending';
export type RunScope = 'single' | 'all' | 'filtered' | 'selected';
export type RunStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
export type RunItemStatus = 'pending' | 'running' | 'retrying' | 'completed' | 'failed' | 'parse_failed' | 'skipped';
export type DuplicateStrategy = 'overwrite' | 'skip' | 'version';
export type Severity = '高' | '中' | '低';
export type ReviewStatus = 'approved' | 'pending' | 'rejected' | string;

/** 方案三：运行时动态注入历史失败样本，不改写 Prompt 正文。默认关闭以兼容历史运行。 */
export interface FailureSampleInjectionConfig {
  enabled: boolean;
  maxSamples: number;
  maxChars: number;
  signals: Array<'false_positive' | 'false_negative' | 'true_positive'>;
}

export const DEFAULT_FAILURE_SAMPLE_INJECTION: FailureSampleInjectionConfig = {
  enabled: false,
  maxSamples: 3,
  maxChars: 6000,
  signals: ['false_positive', 'false_negative'],
};

export interface FailureSample {
  id: string;
  signal: 'false_positive' | 'false_negative' | 'true_positive';
  problemTypes?: string[];
  input?: string | null;
  output?: string | null;
  reason?: string | null;
  sourceRunId?: string | null;
  sourceItemId?: string | null;
}

// YAML 数据集：对话消息
export interface DialogueMessage {
  role: 'assistant' | 'user' | 'system';
  content: string;
}

// YAML 数据集：目标轮次
export interface TargetTurn {
  turn: number;
  role: string;
  original_text: string;
  user_prompt: string;
  note: string;
}

// YAML 数据集：标注标签
export interface CaseLabelInfo {
  problem_types: string[];
  severity: Severity | null;
  comment: string;
  expected_behavior: string;
}

// YAML 数据集：上下文范围
export interface ContextRange {
  mode: string;
}

// YAML 数据集：元数据
export interface CaseMeta {
  session_id?: string;
  user_id?: string;
  task?: string;
  task_item_id?: number | string;
  annotator?: string;
  annotated_at?: string;
  review?: ReviewStatus;
  [key: string]: unknown;
}

// ── 生成模型可见字段开关 ──
// case 各模块对第一步生成模型可见（true）或隐藏（false）。
// 敏感模块（当前错的输出、期望输出、标注等）默认隐藏，避免泄漏答案。

export interface GeneratorFieldVisibility {
  /** 历史对话 messages */
  messages: boolean;
  /** 用户输入 target_turn.user_prompt */
  userPrompt: boolean;
  /** 当前错的输出 target_turn.original_text（默认隐藏） */
  originalText: boolean;
  /** 期望输出 expected_behavior（默认隐藏） */
  expectedBehavior: boolean;
  /** 问题类型 problem_types（默认隐藏） */
  problemTypes: boolean;
  /** 严重程度 severity（默认隐藏） */
  severity: boolean;
  /** 标注备注 label_comment（默认隐藏） */
  labelComment: boolean;
  /** 目标轮备注 target_turn.note（默认隐藏） */
  note: boolean;
}

/** 默认可见性：只给生成模型「历史对话 + 用户输入」，敏感字段一律隐藏 */
export const DEFAULT_GENERATOR_FIELD_VISIBILITY: GeneratorFieldVisibility = {
  messages: true,
  userPrompt: true,
  originalText: false,
  expectedBehavior: false,
  problemTypes: false,
  severity: false,
  labelComment: false,
  note: false,
};

/** 各模块展示名与说明（UI 开关 / Run 详情共用） */
export const GENERATOR_FIELD_VISIBILITY_META: Array<{ key: keyof GeneratorFieldVisibility; label: string; hint: string; sensitive: boolean }> = [
  { key: 'messages', label: '历史对话', hint: 'messages 多轮上下文', sensitive: false },
  { key: 'userPrompt', label: '用户输入', hint: 'target_turn.user_prompt 本轮用户话术', sensitive: false },
  { key: 'originalText', label: '当前错的输出', hint: 'target_turn.original_text 参考答案，隐藏可防泄漏', sensitive: true },
  { key: 'expectedBehavior', label: '期望输出', hint: 'expected_behavior 期望行为描述', sensitive: true },
  { key: 'problemTypes', label: '问题类型', hint: 'label.problem_types 标注的问题类型', sensitive: true },
  { key: 'severity', label: '严重程度', hint: 'label.severity 高/中/低', sensitive: true },
  { key: 'labelComment', label: '标注备注', hint: 'label.comment 标注说明', sensitive: true },
  { key: 'note', label: '轮次备注', hint: 'target_turn.note 目标轮备注', sensitive: true },
];

/** 归一化可见性配置：缺失/非法字段回退默认值（老 run 的 null 也按默认解释） */
export function normalizeGeneratorFieldVisibility(input: unknown): GeneratorFieldVisibility {
  const source = (input && typeof input === 'object' ? (input as Record<string, unknown>) : {});
  const result: GeneratorFieldVisibility = { ...DEFAULT_GENERATOR_FIELD_VISIBILITY };
  for (const key of Object.keys(DEFAULT_GENERATOR_FIELD_VISIBILITY) as Array<keyof GeneratorFieldVisibility>) {
    if (typeof source[key] === 'boolean') result[key] = source[key] as boolean;
  }
  return result;
}

/** 汇总可见/隐藏模块名，用于展示 */
export function describeGeneratorFieldVisibility(visibility: GeneratorFieldVisibility): { visible: string[]; hidden: string[] } {
  const visible: string[] = [];
  const hidden: string[] = [];
  for (const meta of GENERATOR_FIELD_VISIBILITY_META) {
    (visibility[meta.key] ? visible : hidden).push(meta.label);
  }
  return { visible, hidden };
}

// ── 评测模型（第二步 judge）输入可见字段开关 ──
// case 各模块对第二步评测模型的输入是否可见。模型输出（generator_output）= 唯一评判对象，
// 恒定包含、不进开关。评测模型的必选材料是「生成模型输入 + 生成模型输出」；
// 标注参考模块（当前错的输出、期望输出、问题类型、严重程度、标注备注、轮次备注）默认开启，
// 「历史对话」「用户输入」默认关闭。

export interface JudgeFieldVisibility {
  /** 历史对话 messages（可选参考，默认隐藏） */
  messages: boolean;
  /** 用户输入 target_turn.user_prompt（可选参考，默认隐藏） */
  userPrompt: boolean;
  /** 当前错的输出 target_turn.original_text（默认开启） */
  originalText: boolean;
  /** 期望输出 expected_behavior（默认开启） */
  expectedBehavior: boolean;
  /** 问题类型 problem_types（默认开启） */
  problemTypes: boolean;
  /** 严重程度 severity（默认开启） */
  severity: boolean;
  /** 标注备注 label_comment（默认开启） */
  labelComment: boolean;
  /** 目标轮备注 target_turn.note（默认开启） */
  note: boolean;
  /** 生成模型输入（第一步生成模型收到的完整输入；评审判据，必选） */
  generatorInput: boolean;
  /** 生成模型输出（第一步输出；经过生成模型时为唯一评判对象，必选） */
  generatorOutput: boolean;
}

/** 默认可见性：必选材料（生成模型输入/输出）+ 全部标注参考模块默认开启；「历史对话」「用户输入」默认关闭 */
export const DEFAULT_JUDGE_FIELD_VISIBILITY: JudgeFieldVisibility = {
  messages: false,
  userPrompt: false,
  originalText: true,
  expectedBehavior: true,
  problemTypes: true,
  severity: true,
  labelComment: true,
  note: true,
  generatorInput: true,
  generatorOutput: true,
};

/** 各模块展示名与说明（UI 开关 / Run 详情共用） */
export const JUDGE_FIELD_VISIBILITY_META: Array<{ key: keyof JudgeFieldVisibility; label: string; hint: string; sensitive: boolean }> = [
  { key: 'messages', label: '历史对话', hint: 'messages 多轮上下文（参考）', sensitive: false },
  { key: 'userPrompt', label: '用户输入', hint: 'target_turn.user_prompt 本轮用户话术（参考）', sensitive: false },
  { key: 'originalText', label: '当前错的输出', hint: 'target_turn.original_text 参考答案', sensitive: true },
  { key: 'expectedBehavior', label: '期望输出', hint: 'expected_behavior 期望行为描述', sensitive: true },
  { key: 'problemTypes', label: '问题类型', hint: 'label.problem_types 标注的问题类型', sensitive: true },
  { key: 'severity', label: '严重程度', hint: 'label.severity 高/中/低', sensitive: true },
  { key: 'labelComment', label: '标注备注', hint: 'label.comment 标注说明', sensitive: true },
  { key: 'note', label: '轮次备注', hint: 'target_turn.note 目标轮备注', sensitive: true },
  { key: 'generatorInput', label: '生成模型输入', hint: '第一步生成模型收到的完整输入（参考）', sensitive: false },
  { key: 'generatorOutput', label: '生成模型输出', hint: '第一步输出；经过生成模型时为唯一评判对象', sensitive: false },
];

/** 归一化可见性配置：缺失/非法字段回退默认值（老 run 的 null 也按默认解释） */
export function normalizeJudgeFieldVisibility(input: unknown): JudgeFieldVisibility {
  const source = (input && typeof input === 'object' ? (input as Record<string, unknown>) : {});
  const result: JudgeFieldVisibility = { ...DEFAULT_JUDGE_FIELD_VISIBILITY };
  for (const key of Object.keys(DEFAULT_JUDGE_FIELD_VISIBILITY) as Array<keyof JudgeFieldVisibility>) {
    if (typeof source[key] === 'boolean') result[key] = source[key] as boolean;
  }
  return result;
}

/**
 * 评测模型必选材料归真：用于配置「进入新建/追加评测流程」的消费点
 * （表单回显、payload 构造、克隆回退）——老 run / 旧偏好里 generatorInput 可能是 false，
 * 直接沿用会被必选校验拦住；在消费点强制归真即可平滑迁移。
 * 注意：不要用在历史 run 详情的 judgeInput 展示重建（那条路径要忠实还原当时的输入）。
 */
export function enforceJudgeRequiredFields(visibility: JudgeFieldVisibility): JudgeFieldVisibility {
  return { ...visibility, generatorInput: true, generatorOutput: true };
}

/**
 * 旧默认配置识别升级：历史上默认值经历两代，凡是「恰好等于任一代旧默认」
 * （说明用户当时没有主动定制）的落库配置 / 本地偏好，回显时统一升级为当前新默认；
 * 有任何差异视为用户主动选择，原样保留。
 *  - 一代旧默认（~2026-11-27）：历史对话 + 用户输入开启，标注参考与生成模型输入全关
 *  - 二代旧默认（2026-12-04 早）：只开生成模型输入/输出，标注参考全关
 *  - 新默认（当前）：除「历史对话」「用户输入」外全开
 */
export function upgradeLegacyJudgeVisibility(visibility: JudgeFieldVisibility): JudgeFieldVisibility {
  const legacyDefaults: JudgeFieldVisibility[] = [
    // 一代旧默认：历史对话 + 用户输入开，其余全关（generatorOutput 恒开）
    {
      messages: true,
      userPrompt: true,
      originalText: false,
      expectedBehavior: false,
      problemTypes: false,
      severity: false,
      labelComment: false,
      note: false,
      generatorInput: false,
      generatorOutput: true,
    },
    // 二代旧默认：只开生成模型输入/输出
    {
      messages: false,
      userPrompt: false,
      originalText: false,
      expectedBehavior: false,
      problemTypes: false,
      severity: false,
      labelComment: false,
      note: false,
      generatorInput: true,
      generatorOutput: true,
    },
  ];
  const keys = Object.keys(DEFAULT_JUDGE_FIELD_VISIBILITY) as Array<keyof JudgeFieldVisibility>;
  const isLegacyDefault = legacyDefaults.some((legacy) => keys.every((key) => visibility[key] === legacy[key]));
  return isLegacyDefault ? { ...DEFAULT_JUDGE_FIELD_VISIBILITY } : visibility;
}

/** 汇总可见/隐藏模块名，用于展示 */
export function describeJudgeFieldVisibility(visibility: JudgeFieldVisibility): { visible: string[]; hidden: string[] } {
  const visible: string[] = [];
  const hidden: string[] = [];
  for (const meta of JUDGE_FIELD_VISIBILITY_META) {
    (visibility[meta.key] ? visible : hidden).push(meta.label);
  }
  return { visible, hidden };
}

// ── 评测模型输入长度限制 ──

/** 默认不限制（null = 不限制）；正整数 = judge 用户消息总长度上限（字符） */
export const DEFAULT_JUDGE_INPUT_MAX_CHARS: number | null = null;

/** 归一化输入长度上限：0/负数/非法 = 不限制；正整数原样 */
export function normalizeJudgeInputMaxChars(input: unknown): number | null {
  const n = typeof input === 'number' ? input : typeof input === 'string' && input.trim() ? Number(input.trim()) : NaN;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

// ── 是否经过生成模型（run 级流程开关）──
// true（默认）：两步流程（第一步生成 → 第二步评审生成输出）。
// false：跳过第一步生成，直接用 case 错误轮次输出（target_turn.original_text）
// 作为唯一评判对象，单独测试评测模型 + 评测 Prompt 的效果。

export const DEFAULT_USE_GENERATOR = true;

/** 归一化流程开关：boolean 原样；缺失/非法 = true（老 run 按两步解释） */
export function normalizeUseGenerator(input: unknown): boolean {
  return typeof input === 'boolean' ? input : DEFAULT_USE_GENERATOR;
}

export interface PromptRecord {
  id: string;
  name: string;
  description: string | null;
  tags: string[];
  draftSystemPrompt: string;
  createdAt: string;
  updatedAt: string;
  versionCount?: number;
  latestVersionName?: string | null;
}

export interface PromptVersionRecord {
  id: string;
  promptId: string;
  versionName: string;
  systemPrompt: string;
  note: string | null;
  versionType: PromptVersionType;
  contentHash: string;
  createdAt: string;
}

export interface DatasetRecord {
  id: string;
  name: string;
  description: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  totalCases?: number;
  readyCases?: number;
  missingJsonCases?: number;
  missingLabelCases?: number;
  invalidCases?: number;
}

export interface CaseRecord {
  id: string;
  datasetId: string;
  sampleId: string;
  messages: DialogueMessage[];
  targetTurn: TargetTurn;
  problemTypes: string[];
  severity: Severity | null;
  labelComment: string | null;
  expectedBehavior: string | null;
  contextMode: string | null;
  meta: CaseMeta;
  sessionId: string | null;
  annotator: string | null;
  reviewStatus: string | null;
  status: CaseStatus;
  testable: boolean;
  versionNo: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProblemTypeDictRecord {
  id: string;
  code: string;
  name: string;
  display: string;
  sortOrder: number;
  enabled: boolean;
  createdAt: string;
}

export interface EvaluationRunRecord {
  id: string;
  name: string | null;
  promptId: string;
  promptVersionId: string | null;
  matrixBatchId: string | null;
  datasetId: string;
  /** 第二步评测模型（judge，配 Prompt 评第一步输出） */
  model: string;
  /** 第一步生成模型（跑 case 生成 assistant 回复） */
  generatorModel: string | null;
  /** 第一步生成模型 Prompt（空 = zero-shot 不带 system prompt） */
  generatorPromptId: string | null;
  /** 第一步生成模型使用的 Prompt 版本（快照/钉版；空 = 落库时用最新草稿） */
  generatorPromptVersionId: string | null;
  /** 本次 Run 生成模型可见的 case 字段（老 run 未记录时按默认解释） */
  generatorFieldVisibility: GeneratorFieldVisibility;
  /** 本次 Run 评测模型输入可见的 case 字段（模型输出恒可见；老 run 按默认解释） */
  judgeFieldVisibility: JudgeFieldVisibility;
  /** 评测模型输入长度上限（字符；null = 不限制） */
  judgeInputMaxChars: number | null;
  /** 是否经过生成模型（false = 跳过第一步生成，直接评 case 错误轮次输出） */
  useGenerator: boolean;
  /** 发起运行人（登录名；历史 run 为空） */
  createdBy: string | null;
  runScope: RunScope;
  concurrency: number;
  retryCount: number;
  reasoningEffort: ReasoningEffort | null;
  status: RunStatus;
  totalCases: number;
  testableCases: number;
  actualRunCases: number;
  matchedCases: number;
  mismatchedCases: number;
  /** 无法判断（-1）的 case 数：评审跑通但信息不足 */
  undecidedCases: number;
  parseFailedCases: number;
  apiFailedCases: number;
  skippedCases: number;
  accuracy: number | null;
  manualMatchedCases: number;
  manualMismatchedCases: number;
  manualAccuracy: number | null;
  skippedSummary: Record<string, number>;
  startedAt: string;
  finishedAt: string | null;
}

export interface EvaluationRunItemRecord {
  generationSnapshot?: import('./generation-snapshot').GenerationSnapshot | null;
  id: string;
  runId: string;
  caseDbId: string | null;
  caseId: string;
  expectedLabel: string | null;
  /** 第一步生成模型输出（与 generatorOutput 一致，历史兼容） */
  rawModelOutput: string | null;
  generatorOutput: string | null;
  /** 第一步输出与 original_text 的文本匹配 */
  generatorMatched: boolean | null;
  /** 第二步评测模型的评审输出 */
  judgeOutput: string | null;
  judgeScore: number | null;
  /**
   * 五态判定码：1 没问题 / 0 有问题 / -1 无法判断 / / 无法评测 / ! 运行失败（系统态）。
   * 待运行 / 运行中 / 重试中的明细还没有任何结论，为 null——不能落成 `!`（那会被渲染成「运行失败」）。
   */
  judgeVerdictCode?: VerdictCode | null;
  /** AI 模型本身的原始五态判定码（100% 原始，不被人工核验覆盖）；in-flight 明细为 null */
  aiVerdictCode?: VerdictCode | null;
  /** 判定为 `/` 时的原因：judge 评审判定无法评测 / no_eval_target 无可评对象 */
  unscorableReason?: UnscorableReason | null;
  /** 判定为 `!` 时的原因：generator_api_failed / judge_api_failed 调用失败 / judge_empty_output 评审无输出 / parse_failed 解析失败 */
  runFailedReason?: RunFailedReason | null;
  /** 评审输出里解析出的原因/理由/说明 */
  judgeReason?: string | null;
  /** 第二步评测模型收到的用户消息输入（读取时按 case 数据重建展示） */
  judgeInput?: string | null;
  predictedLabel: string | null;
  /** 最终判定：只取第二步评审结论；若有人工核验则优先取人工核验结论；没有评审结论即为 null（展示为「/ 无法评测」） */
  matched: boolean | null;
  /** 判定来源：judge = 第二步评审结论；manual = 人工核验结论；null = 无评审结论（第一步文本比对仅作参考，不参与判定） */
  matchedBy: 'judge' | 'manual' | null;
  /** 人工判定码：1 通过 / 0 不通过 / -1 无法判断 / / 无法评测（`!` 是系统态，不作为人工选项） */
  manualVerdictCode?: VerdictCode | null;
  /** 人工纠偏备注 */
  manualComment?: string | null;
  status: RunItemStatus;
  latencyMs: number | null;
  errorMessage: string | null;
  retryAttempts: number;
  createdAt: string;
}
