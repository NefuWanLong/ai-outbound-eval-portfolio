import { query } from './lib/db';
async function main() {
  const r = await query(`
    select count(*) as stuck_items,
           status
    from jotl97ayswo1_evaluation_run_items
    where status in ('running', 'pending', 'retrying')
    group by status
  `);
  console.log("Stuck items:", JSON.stringify(r.rows, null, 2));

  // Also query which runs these items belong to
  const r2 = await query(`
    select run_id, count(*) as count, status
    from jotl97ayswo1_evaluation_run_items
    where status in ('running', 'pending', 'retrying')
    group by run_id, status
  `);
  console.log("Stuck items by run_id:", JSON.stringify(r2.rows, null, 2));
}
main().catch(console.error);
