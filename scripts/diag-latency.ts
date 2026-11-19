#!/usr/bin/env node
/** 只读诊断：单 case 耗时分布（生成/评审各占多少）、run 并发下的实际吞吐 */
import { config } from 'dotenv';
import { Client } from 'pg';

config({ path: '.env.local', override: true });

async function main() {
  const c = new Client({ connectionString: process.env.USER_POSTGRESQL_URL });
  await c.connect();

  const q = await c.query(
    `select
       count(*)::int as n,
       round(avg(latency_ms))::int as avg_ms,
       round(percentile_cont(0.5) within group (order by latency_ms))::int as p50_ms,
       round(percentile_cont(0.9) within group (order by latency_ms))::int as p90_ms,
       max(latency_ms)::int as max_ms,
       round(avg(retry_attempts)::numeric, 2) as avg_retry
     from jotl97ayswo1_evaluation_run_items
     where status = 'completed' and latency_ms is not null and latency_ms > 0`
  );
  console.log('per-case latency (gen+judge):', JSON.stringify(q.rows[0]));

  const batch = await c.query(
    `select matrix_batch_id, count(*)::int as runs,
            min(started_at) as started, max(finished_at) as finished,
            round(extract(epoch from (max(finished_at) - min(started_at))))::int as wall_s,
            sum(actual_run_cases)::int as cases
       from jotl97ayswo1_evaluation_runs
      where matrix_batch_id is not null and finished_at is not null
      group by matrix_batch_id order by started desc limit 6`
  );
  console.log('\nmatrix batches:');
  for (const r of batch.rows) {
    const calls = r.cases * 2;
    const perMin = r.wall_s > 0 ? Math.round((calls / r.wall_s) * 60) : null;
    console.log(`${String(r.matrix_batch_id).slice(0, 8)} | runs=${r.runs} cases=${r.cases} | wall=${r.wall_s}s | ~${perMin} calls/min`);
  }

  const perRun = await c.query(
    `select r.id, r.matrix_batch_id, r.model, r.concurrency,
            round(extract(epoch from (r.finished_at - r.started_at)))::int as s,
            round(avg(i.latency_ms))::int as avg_item_ms,
            count(i.*)::int as items
       from jotl97ayswo1_evaluation_runs r
       join jotl97ayswo1_evaluation_run_items i on i.run_id = r.id
      where r.finished_at is not null and r.actual_run_cases > 50
      group by r.id order by r.started_at desc limit 6`
  );
  console.log('\nper-run (large):');
  for (const r of perRun.rows) {
    const ideal = r.items > 0 ? (r.items * r.avg_item_ms) / r.concurrency / 1000 : null;
    console.log(`${r.id.slice(0, 8)} conc=${r.concurrency} items=${r.items} avgItem=${r.avg_item_ms}ms | actual=${r.s}s ideal(no throttle)=${ideal ? Math.round(ideal) : '?'}s`);
  }

  await c.end();
}

main().catch((e) => { console.error(e.message); process.exit(1); });
