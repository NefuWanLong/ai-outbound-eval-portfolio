import { config } from 'dotenv';
config({ path: '/workspace/jotl97ayswo1/.env.local' });
import { queryRows, queryOne } from '../lib/db';
import { startEvaluationRun } from '../lib/run-utils';
import { JUDGE_PROMPT_TEMPLATE } from '../lib/prompt-templates';

/**
 * 端到端验证：用真实 worker 跑一个小 run（2 prompt × 2 model，并发 3），
 * 检查是否还会出现 429 / parse_failed。
 */
async function main() {
  const ds = await queryOne<Record<string, unknown>>(
    `select id, name from jotl97ayswo1_datasets order by created_at desc limit 1`
  );
  const prompts = await queryRows<Record<string, unknown>>(
    `select id, name, draft_system_prompt from jotl97ayswo1_prompts order by created_at desc limit 2`
  );
  if (!ds || prompts.length === 0) {
    console.error('缺少 dataset / prompt，无法测试');
    process.exit(1);
  }
  const models = ['model-glm-5.3', 'model-deepseek-v4.1-flash'];

  console.log(`dataset=${ds.name} prompts=${prompts.map((p) => p.name).join(',')}`);
  const batchId = crypto.randomUUID();
  const runIds: string[] = [];
  for (const p of prompts) {
    for (const m of models) {
      const run = await startEvaluationRun({
        promptId: String(p.id),
        promptVersionId: null,
        matrixBatchId: batchId,
        datasetId: String(ds.id),
        model: m,
        generatorModel: 'ai-call',
        generatorPromptId: null,
        generatorPromptVersionId: null,
        generatorSystemPrompt: '',
        useGenerator: true,
        systemPrompt: String(p.draft_system_prompt || JUDGE_PROMPT_TEMPLATE),
        runScope: 'all',
        concurrency: 3,
        retryCount: 1,
        reasoningEffort: null,
        createdBy: null,
      } as never);
      runIds.push(run.id);
    }
  }
  console.log('started runs:', runIds);

  // 轮询直到全部结束（最多 20 分钟）
  const t0 = Date.now();
  for (;;) {
    const rows = await queryRows<Record<string, unknown>>(
      `select id, status, total_cases, actual_run_cases, api_failed_cases, parse_failed_cases, skipped_cases
       from jotl97ayswo1_evaluation_runs where id = any($1::uuid[])`,
      [runIds]
    );
    const done = rows.every((r) => ['completed', 'failed', 'cancelled'].includes(String(r.status)));
    if (done || Date.now() - t0 > 20 * 60_000) {
      console.log('\n=== 最终结果 ===');
      for (const r of rows) {
        console.log(
          `${r.id} [${r.status}] total=${r.total_cases} run=${r.actual_run_cases} apiFailed=${r.api_failed_cases} parseFailed=${r.parse_failed_cases} skipped=${r.skipped_cases}`
        );
      }
      const items = await queryRows<Record<string, unknown>>(
        `select status, count(*)::int as n from jotl97ayswo1_evaluation_run_items
         where run_id = any($1::uuid[]) group by status order by n desc`,
        [runIds]
      );
      console.log('items:', JSON.stringify(items));
      const errs = await queryRows<Record<string, unknown>>(
        `select left(coalesce(error_message,'(empty)'),120) as err, count(*)::int as n
         from jotl97ayswo1_evaluation_run_items
         where run_id = any($1::uuid[]) and status in ('failed','parse_failed')
         group by 1 order by n desc`,
        [runIds]
      );
      console.log('failures:', JSON.stringify(errs, null, 2));
      break;
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
