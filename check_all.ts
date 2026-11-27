import { query } from './lib/db';
async function main() {
  const r = await query(`
    select r.id, r.name, r.model, r.status, r.started_at,
      (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id) as total_items,
      (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id and i.status = 'pending') as pending_items,
      (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id and i.status = 'running') as running_items,
      (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id and i.status = 'failed') as failed_items,
      (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id and i.status = 'skipped') as skipped_items
    from jotl97ayswo1_evaluation_runs r
    order by r.id desc limit 20
  `);
  console.log("Recent Runs:", JSON.stringify(r.rows || r, null, 2));
}
main().catch(console.error);
