import crypto from 'node:crypto';
import { queryOne, queryRows, query } from './db';
import { runEvaluation, type ChatMessage, type ReasoningEffort } from './model-gateway';
import type { EvaluationRunRecord, EvaluationRunItemRecord, RunScope, DialogueMessage, TargetTurn } from './prompt-eval-types';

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
  model: string;
  systemPrompt: string;
  runScope: RunScope;
  caseIds?: string[];
  filters?: { status?: string; severity?: string; search?: string };
  concurrency: number;
  retryCount: number;
  reasoningEffort?: ReasoningEffort | null;
};

// 文本相似度比较（归一化后精确匹配）
function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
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
  const { allCases, runnable } = await getRunnableCases(input);
  const skippedSummary = summarizeSkipped(allCases.map((item) => ({ status: String(item.status), testable: item.testable === true })));
  const run = await queryOne<Record<string, unknown>>(
    `insert into jotl97ayswo1_evaluation_runs
     (prompt_id, prompt_version_id, matrix_batch_id, dataset_id, model, run_scope, concurrency, retry_count, reasoning_effort, status, total_cases, testable_cases, actual_run_cases, skipped_cases, skipped_summary)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'running',$10,$11,$12,$13,$14::jsonb)
     returning *`,
    [input.promptId, promptVersionId, input.matrixBatchId || null, input.datasetId, input.model, input.runScope, input.concurrency, input.retryCount, input.reasoningEffort || null, allCases.length, allCases.filter((item) => item.testable === true).length, runnable.length, allCases.length - runnable.length, JSON.stringify(skippedSummary)]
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
  try {
    await mapWithConcurrency(runnable, input.concurrency, async (item) => {
      const targetTurn = (item.target_turn || {}) as TargetTurn;
      const originalText = targetTurn.original_text || '';
      const messages = (item.messages || []) as DialogueMessage[];
      const chatMessages: ChatMessage[] = messages.map((m) => ({ role: m.role, content: m.content }));
      await query(
        `update jotl97ayswo1_evaluation_run_items
         set status = 'running'
         where run_id = $1 and case_db_id = $2`,
        [runId, item.id]
      );

      const retryResult = await runWithRetry(
        () => runEvaluation({ model: input.model, systemPrompt: input.systemPrompt, messages: chatMessages, reasoningEffort: input.reasoningEffort || undefined }),
        input.retryCount,
        async (attempt) => {
          await query(
            `update jotl97ayswo1_evaluation_run_items
             set status = 'retrying', retry_attempts = $3
             where run_id = $1 and case_db_id = $2`,
            [runId, item.id, attempt]
          );
        }
      );

      if (!retryResult.ok) {
        const message = retryResult.error instanceof Error ? retryResult.error.message : 'Model API failed';
        await query(
          `update jotl97ayswo1_evaluation_run_items
           set status = 'failed', error_message = $3, retry_attempts = $4
           where run_id = $1 and case_db_id = $2`,
          [runId, item.id, message, retryResult.attempts]
        );
        await refreshRunCounts(runId);
        return;
      }

      const result = retryResult.value;
      const isParseFailed = !result.rawModelOutput || !result.rawModelOutput.trim();
      const matched = isParseFailed ? null : computeTextMatch(result.rawModelOutput, originalText);
      await query(
        `update jotl97ayswo1_evaluation_run_items
         set raw_model_output = $3,
             predicted_label = $4,
             matched = $5,
             status = $6,
             latency_ms = $7,
             retry_attempts = $8
         where run_id = $1 and case_db_id = $2`,
        [runId, item.id, result.rawModelOutput, result.rawModelOutput, matched, isParseFailed ? 'parse_failed' : 'completed', result.latencyMs, retryResult.attempts]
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
  model: string;
  systemPrompt: string;
  messages: ChatMessage[];
  originalText: string;
  reasoningEffort?: ReasoningEffort | null;
  retryCount?: number;
}

export interface SingleCaseEvaluationResult {
  status: 'completed' | 'parse_failed' | 'failed';
  generatedText: string | null;
  matched: boolean | null;
  rawModelOutput: string | null;
  errorMessage: string | null;
  latencyMs: number | null;
  retryAttempts: number;
}

// 临时单 case 评测：只跑模型、算文本匹配，不写任何数据库记录。
export async function runSingleCaseEvaluation(input: SingleCaseEvaluationInput): Promise<SingleCaseEvaluationResult> {
  const retryCount = Math.max(0, Math.min(2, input.retryCount ?? 1));
  const retryResult = await runWithRetry(
    () => runEvaluation({ model: input.model, systemPrompt: input.systemPrompt, messages: input.messages, reasoningEffort: input.reasoningEffort || undefined }),
    retryCount
  );

  if (!retryResult.ok) {
    const message = retryResult.error instanceof Error ? retryResult.error.message : 'Model API failed';
    return { status: 'failed', generatedText: null, matched: null, rawModelOutput: null, errorMessage: message, latencyMs: null, retryAttempts: retryResult.attempts };
  }

  const result = retryResult.value;
  const isParseFailed = !result.rawModelOutput || !result.rawModelOutput.trim();
  const matched = isParseFailed ? null : computeTextMatch(result.rawModelOutput, input.originalText);
  return {
    status: isParseFailed ? 'parse_failed' : 'completed',
    generatedText: result.rawModelOutput,
    matched,
    rawModelOutput: result.rawModelOutput,
    errorMessage: null,
    latencyMs: result.latencyMs,
    retryAttempts: retryResult.attempts,
  };
}

export function mapRunItem(row: Record<string, unknown>): EvaluationRunItemRecord {
  return {
    id: String(row.id),
    runId: String(row.run_id),
    caseDbId: row.case_db_id ? String(row.case_db_id) : null,
    caseId: String(row.case_id),
    expectedLabel: row.expected_label ? String(row.expected_label) : null,
    rawModelOutput: row.raw_model_output ? String(row.raw_model_output) : null,
    predictedLabel: row.predicted_label ? String(row.predicted_label) : null,
    matched: row.matched === null ? null : row.matched === true,
    status: row.status as EvaluationRunItemRecord['status'],
    latencyMs: row.latency_ms === null ? null : Number(row.latency_ms),
    errorMessage: row.error_message ? String(row.error_message) : null,
    retryAttempts: Number(row.retry_attempts || 0),
    createdAt: String(row.created_at),
  };
}

export { toRunRecord };
