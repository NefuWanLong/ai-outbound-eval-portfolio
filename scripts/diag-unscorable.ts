import { config } from 'dotenv';
config({ path: '/workspace/jotl97ayswo1/.env.local' });
import { queryRows } from '../lib/db';
import { summarizeRunItems } from '../lib/run-utils';
import type { VerdictCode } from '../lib/verdict';

// 诊断：一次（或多次）运行里，`/`（无法评测）与 `!`（运行失败）各由哪些原因构成？
// 直接走读路径（summarizeRunItems），与 /api/runs、运行详情页同一口径：
//   / judge            评审明确判定「不可评测」（正式结论）
//   / no_eval_target   无可评对象（生成模型无输出 / case 无原始回复）
//   ! generator_api_failed / judge_api_failed / judge_empty_output / parse_failed
// 用法：pnpm exec tsx --env-file=.env.local scripts/diag-unscorable.ts [runId ...]   （不传 = 全部已结束的 run）
async function main() {
  const runIds = process.argv.slice(2);
  const where = runIds.length ? `where r.id = any($1::uuid[])` : `where r.status in ('completed','failed','cancelled')`;
  const params: unknown[] = runIds.length ? [runIds] : [];
  const runs = await queryRows<{ id: string; status: string; use_generator: boolean }>(
    `select r.id, r.status, r.use_generator from jotl97ayswo1_evaluation_runs r ${where} order by r.started_at desc`,
    params
  );
  const items = await queryRows<Record<string, unknown>>(
    `select i.run_id, i.status, i.matched, i.judge_verdict, i.judge_output, i.generator_output, i.raw_model_output, i.error_message, i.manual_verdict,
            c.target_turn ->> 'original_text' as original_text
       from jotl97ayswo1_evaluation_run_items i
       left join jotl97ayswo1_cases c on c.id = i.case_db_id
      ${runIds.length ? 'where i.run_id = any($1::uuid[])' : ''}`,
    params
  );
  const byRun = new Map<string, Record<string, unknown>[]>();
  for (const it of items) {
    const arr = byRun.get(String(it.run_id)) || [];
    arr.push(it);
    byRun.set(String(it.run_id), arr);
  }

  const total = { matched: 0, mismatched: 0, undecided: 0, judge: 0, noEvalTarget: 0, gen: 0, judgeApi: 0, empty: 0, parse: 0, skipped: 0 };
  console.log('run\tstatus\t1\t0\t-1\t/ judge\t/ no_eval_target\t! gen_api\t! judge_api\t! empty\t! parse\tskipped');
  for (const run of runs) {
    const s = summarizeRunItems(byRun.get(run.id) || [], { useGenerator: run.use_generator });
    total.matched += s.matchedCases; total.mismatched += s.mismatchedCases; total.undecided += s.undecidedCases;
    total.judge += s.judgeUnscorableCases; total.noEvalTarget += s.noEvalTargetCases;
    total.gen += s.generatorApiFailedCases; total.judgeApi += s.judgeApiFailedCases;
    total.empty += s.judgeEmptyOutputCases; total.parse += s.parseFailedCases; total.skipped += s.skippedItems;
    console.log([run.id.slice(0, 8), run.status, s.matchedCases, s.mismatchedCases, s.undecidedCases, s.judgeUnscorableCases, s.noEvalTargetCases, s.generatorApiFailedCases, s.judgeApiFailedCases, s.judgeEmptyOutputCases, s.parseFailedCases, s.skippedItems].join('\t'));
  }
  console.log(`\nruns=${runs.length}\t1=${total.matched}\t0=${total.mismatched}\t-1=${total.undecided}\t/=${total.judge + total.noEvalTarget} (judge ${total.judge} + no_eval_target ${total.noEvalTarget})\t!=${total.gen + total.judgeApi + total.empty + total.parse} (gen_api ${total.gen} + judge_api ${total.judgeApi} + empty ${total.empty} + parse ${total.parse})\tskipped=${total.skipped}`);

  // 全库：入库 judge_verdict 的原始分布（核对迁移回填是否到位）
  const dist = await queryRows<{ v: string; status: string; n: number }>(
    `select coalesce(judge_verdict, '<NULL>') as v, status, count(*)::int as n
       from jotl97ayswo1_evaluation_run_items group by 1, 2 order by 1, 2`
  );
  console.log('\n=== 全库 judge_verdict × status ===');
  for (const d of dist) console.log(`${d.v.padEnd(6)} ${d.status.padEnd(13)} ${d.n}`);
  const codes = (['1', '0', '-1', '/', '!'] as VerdictCode[]);
  const bad = dist.filter((d) => !codes.includes(d.v as VerdictCode) && d.v !== '<NULL>');
  if (bad.length) console.log(`\n⚠️ 库里存在非法 judge_verdict：${bad.map((d) => `${d.v}(${d.n})`).join(', ')}`);
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
