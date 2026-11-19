#!/usr/bin/env node
/** 只读诊断：限流器配置、模型 Key 分布、历史 run 耗时与调用次数（不打印任何 Key 明文） */
import { config } from 'dotenv';
import { Client } from 'pg';

config({ path: '.env.local', override: true });

async function main() {
  const c = new Client({ connectionString: process.env.USER_POSTGRESQL_URL });
  await c.connect();

  const settings = await c.query(
    `select base_url, api_key, custom_models from jotl97ayswo1_model_settings where key = 'default'`
  );
  for (const row of settings.rows) {
    const key = String(row.api_key || '');
    const customs = Array.isArray(row.custom_models) ? row.custom_models : [];
    console.log('global base_url:', row.base_url, '| global key set:', key.length > 0, 'len', key.length);
    console.log('custom models:', customs.length);
    for (const m of customs) {
      console.log('  -', m.id, '| ownBaseUrl:', Boolean(m.baseUrl), '| ownKey:', Boolean(m.apiKey), '| sameAsGlobal:', m.apiKey ? m.apiKey === key : null);
    }
  }

  const envKey = (process.env.MODEL_API_KEY || '').trim();
  console.log('env MODEL_API_KEY set:', envKey.length > 0, '| MODEL_RPM_LIMIT:', process.env.MODEL_RPM_LIMIT || '(default 50)', '| MODEL_RPM_BURST:', process.env.MODEL_RPM_BURST || '(default 4)');

  const runs = await c.query(
    `select r.id, r.model, r.generator_model, r.concurrency, r.status,
            r.actual_run_cases, r.api_failed_cases, r.parse_failed_cases,
            round(extract(epoch from (r.finished_at - r.started_at)))::int as seconds,
            (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id)::int as items,
            (select count(*) from jotl97ayswo1_evaluation_run_items i where i.run_id = r.id and i.status = 'failed')::int as failed
       from jotl97ayswo1_evaluation_runs r
      order by r.started_at desc limit 15`
  );
  console.log('\nrecent runs:');
  for (const r of runs.rows) {
    const calls = r.items * 2;
    const perMin = r.seconds > 0 ? Math.round((calls / r.seconds) * 60) : null;
    console.log(
      `${r.id.slice(0, 8)} | judge=${r.model} gen=${r.generator_model} | conc=${r.concurrency} | ${r.status} | items=${r.items} failed=${r.failed} | ${r.seconds}s | ~${perMin} calls/min`
    );
  }

  const totals = await c.query(
    `select count(*)::int as n, sum(actual_run_cases)::int as cases,
            round(avg(extract(epoch from (finished_at - started_at))))::int as avg_seconds
       from jotl97ayswo1_evaluation_runs where finished_at is not null`
  );
  console.log('all-run summary:', JSON.stringify(totals.rows[0]));

  await c.end();
}

main().catch((e) => { console.error(e.message); process.exit(1); });
