import { config } from 'dotenv';
config({ path: '/workspace/jotl97ayswo1/.env.local' });
import { queryRows } from '../lib/db';

async function main() {
  console.log('=== 12:57 之后的 run ===');
  const runs = await queryRows<Record<string, unknown>>(
    `select r.id, r.status, r.model, r.reasoning_effort, r.started_at, r.finished_at,
            r.total_cases, r.actual_run_cases, r.api_failed_cases, r.parse_failed_cases, r.skipped_cases,
            r.concurrency, r.retry_count
     from jotl97ayswo1_evaluation_runs r
     where r.started_at > timestamp '2026-11-19 12:57:00'
     order by r.started_at desc`
  );
  console.log('count', runs.length);
  for (const r of runs) {
    console.log(
      `${r.id} [${r.status}] model=${r.model} effort=${r.reasoning_effort} total=${r.total_cases} run=${r.actual_run_cases} apiFailed=${r.api_failed_cases} parseFailed=${r.parse_failed_cases} skipped=${r.skipped_cases} conc=${r.concurrency} retry=${r.retry_count} started=${r.started_at}`
    );
  }

  const items = await queryRows<Record<string, unknown>>(
    `select i.status, count(*)::int as n, min(i.created_at) as first, max(i.created_at) as last
     from jotl97ayswo1_evaluation_run_items i
     join jotl97ayswo1_evaluation_runs r on r.id = i.run_id
     where r.started_at > timestamp '2026-11-19 12:57:00'
     group by i.status`
  );
  console.log('\n=== 12:57 后 item 状态 ===');
  console.log(JSON.stringify(items, null, 2));

  const errs = await queryRows<Record<string, unknown>>(
    `select left(coalesce(i.error_message,'(empty)'),160) as err, i.status, count(*)::int as n
     from jotl97ayswo1_evaluation_run_items i
     join jotl97ayswo1_evaluation_runs r on r.id = i.run_id
     where r.started_at > timestamp '2026-11-19 12:57:00'
       and i.status in ('failed','parse_failed')
     group by 1,2 order by n desc`
  );
  console.log('\n=== 12:57 后失败原因 ===');
  console.log(JSON.stringify(errs, null, 2));
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
