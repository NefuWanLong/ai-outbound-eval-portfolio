import { query } from './lib/db';
async function main() {
  const r = await query(`
    select r.id, r.status, r.started_at, 
      count(i.id) filter (where i.status = 'pending') as pending_count,
      count(i.id) filter (where i.status = 'running' or i.status = 'retrying') as inflight_count,
      max(i.created_at) as last_item_created
    from jotl97ayswo1_evaluation_runs r
    left join jotl97ayswo1_evaluation_run_items i on r.id = i.run_id
    where r.status = 'running'
    group by r.id
    order by r.started_at asc
  `);
  console.log("Stuck runs:", JSON.stringify(r.rows || r, null, 2));
}
main().catch(console.error);
