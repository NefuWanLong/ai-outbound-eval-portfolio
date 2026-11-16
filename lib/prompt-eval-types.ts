import type { ReasoningEffort } from './model-gateway';

export type PromptVersionType = 'manual' | 'run_snapshot';
export type CaseStatus = 'ready' | 'missing_json' | 'missing_label' | 'invalid_json' | 'invalid_label' | 'duplicate_pending';
export type RunScope = 'single' | 'all' | 'filtered' | 'selected';
export type RunStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
export type RunItemStatus = 'pending' | 'running' | 'retrying' | 'completed' | 'failed' | 'parse_failed' | 'skipped';
export type DuplicateStrategy = 'overwrite' | 'skip' | 'version';
export type Severity = '高' | '中' | '低';
export type ReviewStatus = 'approved' | 'pending' | 'rejected' | string;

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
  parseFailedCases: number;
  apiFailedCases: number;
  skippedCases: number;
  accuracy: number | null;
  skippedSummary: Record<string, number>;
  startedAt: string;
  finishedAt: string | null;
}

export interface EvaluationRunItemRecord {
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
  predictedLabel: string | null;
  /** 最终判定：优先第二步评审结论，未判定时回退第一步文本匹配 */
  matched: boolean | null;
  /** 判定来源：judge = 第二步评审结论；text_match = 评审未给出结论，回退与 original_text 的文本精确匹配 */
  matchedBy: 'judge' | 'text_match' | null;
  status: RunItemStatus;
  latencyMs: number | null;
  errorMessage: string | null;
  retryAttempts: number;
  createdAt: string;
}
