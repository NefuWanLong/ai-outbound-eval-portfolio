import { config } from 'dotenv';
config({ path: '/workspace/jotl97ayswo1/.env.local' });
import { queryRows } from '../lib/db';

async function main() {
  const cols = await queryRows<Record<string, unknown>>(
    `select column_name from information_schema.columns where table_name='jotl97ayswo1_evaluation_runs' order by ordinal_position`
  );
  console.log('RUNS:', cols.map((c) => c.column_name).join(', '));
  const icols = await queryRows<Record<string, unknown>>(
    `select column_name from information_schema.columns where table_name='jotl97ayswo1_evaluation_run_items' order by ordinal_position`
  );
  console.log('ITEMS:', icols.map((c) => c.column_name).join(', '));
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
