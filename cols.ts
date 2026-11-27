import { query } from './lib/db';
async function main() {
  const itemCols = await query("select column_name from information_schema.columns where table_name = 'jotl97ayswo1_evaluation_runs'");
  console.log('runs cols:', (itemCols.rows || itemCols).map((c:any) => c.column_name).join(', '));
}
main().catch(console.error);
