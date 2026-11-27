import { query } from './lib/db';
async function main() {
  const r = await query(`
    select r.id, r.model, r.status, r.started_at
    from jotl97ayswo1_evaluation_runs r
    where r.status = 'running' or r.status = 'pending'
  `);
  console.log("Running/Pending Runs:", JSON.stringify(r.rows || r, null, 2));
}
main().catch(console.error);
