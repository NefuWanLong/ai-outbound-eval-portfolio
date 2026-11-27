import { query } from './lib/db';
async function main() {
  const r = await query(`
    select r.id, r.model, r.status, r.started_at,
      (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id) as total_items,
      (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id and i.status = 'skipped') as skipped_items
    from jotl97ayswo1_evaluation_runs r
    where r.model = 'model-deepseek-v4.1-flash'
    order by r.started_at desc nulls first limit 10
  `);
  console.log("Runs:", JSON.stringify(r.rows || r, null, 2));
}
main().catch(console.error);
