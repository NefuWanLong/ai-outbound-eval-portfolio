import type { CaseLabel, Provider, ReasoningEffort } from './model-gateway';

export type PromptVersionType = 'manual' | 'run_snapshot';
export type CaseStatus = 'ready' | 'missing_json' | 'missing_label' | 'invalid_json' | 'invalid_label' | 'duplicate_pending';
export type RunScope = 'single' | 'all' | 'filtered' | 'selected';
export type RunStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
export type RunItemStatus = 'pending' | 'running' | 'retrying' | 'completed' | 'failed' | 'parse_failed' | 'skipped';
export type DuplicateStrategy = 'overwrite' | 'skip' | 'version';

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
  caseId: string;
  caseJson: unknown | null;
  caseJsonFileName: string | null;
  csvLabel: CaseLabel | null;
  csvDescription: string | null;
  csvGroundTruth: string | null;
  csvSourceTraceUrl: string | null;
  csvCaseCategoryRaw: string | null;
  status: CaseStatus;
  testable: boolean;
  versionNo: number;
  createdAt: string;
  updatedAt: string;
}

export interface EvaluationRunRecord {
  id: string;
  promptId: string;
  promptVersionId: string | null;
  matrixBatchId: string | null;
  datasetId: string;
  provider: Provider;
  model: string;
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
  expectedLabel: CaseLabel | null;
  rawModelOutput: string | null;
  predictedLabel: CaseLabel | null;
  matched: boolean | null;
  status: RunItemStatus;
  latencyMs: number | null;
  errorMessage: string | null;
  retryAttempts: number;
  createdAt: string;
}
