import { query } from './lib/db';
async function main() {
  const r = await query(`
    select r.id, r.model, r.status, r.started_at,
      (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id) as total_items
    from jotl97ayswo1_evaluation_runs r
    order by r.started_at desc nulls first limit 10
  `);
  console.log("Recent Runs by started_at:", JSON.stringify(r.rows, null, 2));
}
main().catch(console.error);
