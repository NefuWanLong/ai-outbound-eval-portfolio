import { config } from 'dotenv';
config({ path: '/workspace/jotl97ayswo1/.env.local' });
import { queryRows } from '../lib/db';

async function main() {
  // 与 app/api/analytics/route.ts 修复后的查询保持一致（无 run_scope 过滤）
  const rows = await queryRows<Record<string, unknown>>(
    `select r.id,
            coalesce(r.matrix_batch_id, r.id) as batch_key,
            p.name as prompt_name,
            r.model,
            r.matched_cases,
            r.mismatched_cases,
            r.actual_run_cases,
            r.started_at
     from jotl97ayswo1_evaluation_runs r
     join jotl97ayswo1_prompts p on p.id = r.prompt_id
     left join jotl97ayswo1_prompt_groups g on g.id = p.group_id
     join jotl97ayswo1_datasets d on d.id = r.dataset_id
     where r.status = 'completed'
     order by r.started_at desc, r.id desc`
  );
  console.log('analytics rows (batches = runs here):', rows.length);
  console.log(JSON.stringify(rows.slice(0, 5), null, 2));
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
