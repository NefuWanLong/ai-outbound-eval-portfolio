import { config } from 'dotenv';
import { Client } from 'pg';
config({ path: '.env.local', override: true });
(async () => {
  const c = new Client({ connectionString: process.env.USER_POSTGRESQL_URL });
  await c.connect();
  const t0 = Date.now();
  for (let i = 0; i < 50; i++) await c.query('select 1');
  console.log('DB round-trip avg ms:', ((Date.now() - t0) / 50).toFixed(2));
  const r = await c.query(`select count(*)::int n from jotl97ayswo1_evaluation_run_items`);
  console.log('total run items:', r.rows[0].n);
  const d = await c.query(`select dataset_id, count(*)::int n from jotl97ayswo1_cases group by dataset_id order by n desc limit 5`);
  console.log('cases per dataset:', JSON.stringify(d.rows));
  await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
