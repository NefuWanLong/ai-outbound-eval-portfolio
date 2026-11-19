import { config } from 'dotenv';
config({ path: '/workspace/jotl97ayswo1/.env.local' });
import { queryRows } from '../lib/db';

async function main() {
  const rows = await queryRows<Record<string, unknown>>(
    `select i.id, i.run_id, i.case_id, i.status, i.retry_attempts,
            length(coalesce(i.judge_output,'')) as judge_len,
            length(coalesce(i.generator_output,'')) as gen_len,
            left(coalesce(i.judge_output,''), 200) as judge_head,
            r.model, r.reasoning_effort, r.generator_model
     from jotl97ayswo1_evaluation_run_items i
     join jotl97ayswo1_evaluation_runs r on r.id = i.run_id
     where i.status = 'parse_failed'
     order by i.id desc limit 12`
  );
  console.log(JSON.stringify(rows, null, 2));
  const agg = await queryRows<Record<string, unknown>>(
    `select r.model, r.reasoning_effort,
            count(*)::int as n,
            avg(length(coalesce(i.judge_output,'')))::int as avg_len,
            sum(case when coalesce(i.judge_output,'')='' then 1 else 0 end)::int as empty_cnt
     from jotl97ayswo1_evaluation_run_items i
     join jotl97ayswo1_evaluation_runs r on r.id = i.run_id
     where i.status = 'parse_failed'
     group by r.model, r.reasoning_effort`
  );
  console.log('AGG', JSON.stringify(agg, null, 2));
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
