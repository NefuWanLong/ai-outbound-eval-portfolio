import { query } from './lib/db';
async function main() {
  const r = await query(`
    select r.id, r.model, r.status, r.started_at,
      (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id) as total_items
    from jotl97ayswo1_evaluation_runs r
    where r.status = 'pending' or r.status = 'running'
  `);
  console.log("Pending Runs:", JSON.stringify(r.rows || r, null, 2));
}
main().catch(console.error);
