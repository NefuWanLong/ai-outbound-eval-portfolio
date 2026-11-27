import { query } from './lib/db';
async function main() {
  const r = await query(`
    select r.id, r.name, r.model, r.status, r.started_at,
      (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id) as total_items,
      (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id and i.status = 'pending') as pending_items
    from jotl97ayswo1_evaluation_runs r
    where r.status = 'running' or r.status = 'pending'
    order by r.started_at desc nulls first limit 5
  `);
  console.log("Latest Runs:", JSON.stringify(r.rows || r, null, 2));
}
main().catch(console.error);
