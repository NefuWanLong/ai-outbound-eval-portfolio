import { config } from 'dotenv';
config({ path: '/workspace/jotl97ayswo1/.env.local' });
import { queryRows } from '../lib/db';

async function main() {
  console.log('=== 最近 6 小时的 run 状态分布 ===');
  const runs = await queryRows<Record<string, unknown>>(
    `select r.id, r.status, r.model, r.prompt_id, r.started_at, r.finished_at,
            r.total_cases, r.actual_run_cases, r.api_failed_cases, r.parse_failed_cases,
            r.skipped_cases,
            coalesce(r.matrix_batch_id, r.id) as batch_key,
            r.concurrency, r.retry_count
     from jotl97ayswo1_evaluation_runs r
     where r.started_at > now() - interval '6 hours'
     order by r.started_at desc`
  );
  for (const r of runs) {
    console.log(
      `${r.id} [${r.status}] model=${r.model} batch=${r.batch_key} total=${r.total_cases} run=${r.actual_run_cases} apiFailed=${r.api_failed_cases} parseFailed=${r.parse_failed_cases} skipped=${r.skipped_cases} conc=${r.concurrency} retry=${r.retry_count} started=${r.started_at}`
    );
  }

  console.log('\n=== 最近 6 小时 item 状态分布 ===');
  const byStatus = await queryRows<Record<string, unknown>>(
    `select i.status, count(*)::int as cnt
     from jotl97ayswo1_evaluation_run_items i
     join jotl97ayswo1_evaluation_runs r on r.id = i.run_id
     where r.started_at > now() - interval '6 hours'
     group by i.status order by cnt desc`
  );
  for (const s of byStatus) console.log(`  ${s.cnt}\t${s.status}`);

  console.log('\n=== failed item 错误归类（最近 6 小时） ===');
  const failed = await queryRows<Record<string, unknown>>(
    `select i.id, i.run_id, i.case_id, i.retry_attempts, i.status,
            left(coalesce(i.error_message, ''), 300) as err
     from jotl97ayswo1_evaluation_run_items i
     join jotl97ayswo1_evaluation_runs r on r.id = i.run_id
     where r.started_at > now() - interval '6 hours'
       and i.status in ('failed', 'parse_failed')
     order by i.id desc
     limit 600`
  );
  const buckets = new Map<string, number>();
  for (const f of failed) {
    const err = String(f.err || '');
    let key: string;
    if (/429|TOO_MANY_REQUESTS|rate.?limit/i.test(err)) key = '429 rate limit';
    else if (/list index out of range/i.test(err)) key = '400 list index out of range';
    else if (/empty|空|无生成输入/i.test(err)) key = 'empty input/output';
    else if (/timeout|timed out|aborted|ECONNRESET|fetch failed/i.test(err)) key = 'network/timeout';
    else if (/Model API 5\d\d/.test(err)) key = '5xx';
    else key = err.slice(0, 140) || '(no error_message)';
    buckets.set(key, (buckets.get(key) || 0) + 1);
  }
  console.log('failed+parse_failed 总数:', failed.length);
  for (const [k, v] of Array.from(buckets.entries()).sort((a, b) => b[1] - a[1])) {
    console.log(`  ${v}\t${k}`);
  }

  console.log('\n=== 样本（前 30 条失败明细） ===');
  for (const f of failed.slice(0, 30)) {
    console.log(`item=${f.id} run=${f.run_id} case=${f.case_id} retry=${f.retry_attempts} status=${f.status} :: ${f.err}`);
  }
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
