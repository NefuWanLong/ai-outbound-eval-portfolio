import { query } from './lib/db';
async function main() {
  const r = await query(`
    select r.id, r.name, r.model, r.status, r.started_at,
      (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id) as total_items,
      (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id and i.status = 'pending') as pending_items,
      (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id and (i.status = 'running' or i.status = 'retrying')) as inflight_items,
      (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id and i.status in ('completed', 'failed', 'parse_failed', 'skipped')) as done_items
    from jotl97ayswo1_evaluation_runs r
    where r.model = 'model-deepseek-v4.1-flash'
    order by r.started_at desc limit 5
  `);
  console.log("Runs:", JSON.stringify(r.rows || r, null, 2));
}
main().catch(console.error);
