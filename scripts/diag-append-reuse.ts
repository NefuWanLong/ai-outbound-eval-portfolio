/* 对比基准 run 与追加 run 的延迟分布：判断追加 run 是否复用了生成结果（复用时总延迟应明显更小）。 */
import { getPool } from '../lib/db';

async function main() {
  const pool = getPool();
  const q = (sql: string) => pool.query(sql).then((r) => console.log(JSON.stringify(r.rows)));

  console.log('APPEND completed latency:');
  await q(`select min(latency_ms) as min_l, max(latency_ms) as max_l, avg(latency_ms)::int as avg_l
           from jotl97ayswo1_evaluation_run_items
           where run_id = 'd75309eb-a919-4517-bf96-fff3b7d4836d' and status = 'completed'`);

  console.log('BASE completed latency:');
  await q(`select min(latency_ms) as min_l, max(latency_ms) as max_l, avg(latency_ms)::int as avg_l
           from jotl97ayswo1_evaluation_run_items
           where run_id = 'fbd61783-a668-4f56-bee8-d6b85c53b301' and status = 'completed'`);

  // batch 64f2ea39 per-run
  console.log('batch 64f2ea39 per-run (n, retried, avg_l):');
  await q(`select run_id, count(*)::int as n, count(*) filter (where retry_attempts > 0)::int as retried, avg(latency_ms)::int as avg_l
           from jotl97ayswo1_evaluation_run_items
           where run_id in ('d0406fcb-c478-4f0c-8879-e667338a7dc6','bf9545d3-c149-43c5-8550-30aff09fe7d3','8db6a067-42a3-4928-aca8-04c9989d671c','cca47482-e587-448d-839f-995002db6bc0','84849bf9-2d38-45da-aad4-0f04be797bba')
           group by run_id`);
  await pool.end();
}

main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
