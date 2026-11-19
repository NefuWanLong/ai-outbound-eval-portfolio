import { config } from 'dotenv';
import { Client } from 'pg';
config({ path: '/workspace/jotl97ayswo1/.env.local', override: true });

function host(u: string) { try { return new URL(u).host; } catch { return u; } }
function fp(k: string) { return k ? `${k.slice(0,4)}…len${k.length}` : '(none)'; }

(async () => {
  const c = new Client({ connectionString: process.env.USER_POSTGRESQL_URL });
  await c.connect();
  const r = await c.query(`select base_url, api_key, custom_models from jotl97ayswo1_model_settings where key='default'`);
  const row = r.rows[0];
  console.log('GLOBAL host =', host(row.base_url), '| key', fp(row.api_key));
  for (const m of (row.custom_models || [])) {
    console.log('CUSTOM', m.id, '| host =', host(m.baseUrl || row.base_url), '| key', fp(m.apiKey || row.api_key), '| sameKeyAsGlobal =', (m.apiKey || row.api_key) === row.api_key);
  }
  // 生成/评测模型使用情况
  const usage = await c.query(`
    select generator_model, model, count(*)::int as runs
    from jotl97ayswo1_evaluation_runs
    group by generator_model, model order by runs desc limit 10`);
  console.log('\nmodel pair usage:');
  for (const u of usage.rows) console.log(`  gen=${u.generator_model} judge=${u.model} -> ${u.runs} runs`);
  await c.end();
})().catch(e => { console.error(e.message); process.exit(1); });
