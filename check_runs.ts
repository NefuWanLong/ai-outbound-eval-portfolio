import { queryRows } from './lib/db';
async function main() {
  const r = await queryRows(`
    select r.id, r.name, r.model, r.status, r.started_at,
           (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id) as item_count
    from jotl97ayswo1_evaluation_runs r
    where (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id) = 0
    order by r.started_at desc limit 10
  `);
  console.log(JSON.stringify(r, null, 2));
}
main().catch(console.error);
