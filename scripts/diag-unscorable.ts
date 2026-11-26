import { config } from 'dotenv';
config({ path: '/workspace/jotl97ayswo1/.env.local' });
import { queryRows } from '../lib/db';
import { parseJudgeVerdict, resolveItemAiVerdict } from '../lib/run-utils';

// 诊断：`/`（无法评测）这一桶到底由哪些原因构成？
//   judge_said_unscorable : 评审模型明确输出「不可评测 / 无法评测 / /」等判定（judge_verdict = '/'）
//   empty_judge_output    : 评审输出为空
//   unparsed              : 评审有输出，但当前解析器解析不出判定码
async function main() {
  const runIds = process.argv.slice(2);
  const where = runIds.length ? `and i.run_id = any($1::uuid[])` : '';
  const params: unknown[] = runIds.length ? [runIds] : [];
  const rows = await queryRows<Record<string, unknown>>(
    `select i.run_id, i.case_id, i.status, i.matched, i.judge_verdict, i.judge_output, i.generator_output, i.error_message, r.use_generator
     from jotl97ayswo1_evaluation_run_items i
     join jotl97ayswo1_evaluation_runs r on r.id = i.run_id
     where i.status <> 'skipped' ${where}
     order by i.run_id, i.case_id`,
    params
  );
  const buckets = new Map<string, { count: number; sample: string[] }>();
  const bump = (runId: string, key: string, caseId: string) => {
    const k = `${runId}\t${key}`;
    let b = buckets.get(k);
    if (!b) { b = { count: 0, sample: [] }; buckets.set(k, b); }
    b.count += 1;
    if (b.sample.length < 2) b.sample.push(caseId);
  };
  for (const row of rows) {
    const res = resolveItemAiVerdict(row);
    const runId = String(row.run_id).slice(0, 8);
    let key = `verdict=${res.code}`;
    if (res.code === '/') {
      if (row.status === 'failed') key += ' [api_failed]';
      else if (!row.judge_output) key += ' [empty_judge_output]';
      else if (res.judgeVerdict && res.judgeVerdict.code === '/') key += ' [judge_said_unscorable]';
      else if (res.judgeVerdict && res.judgeVerdict.code === null) key += ' [unparsed]';
      else key += ' [other]';
    }
    bump(runId, key, String(row.case_id));
  }
  const keys = Array.from(buckets.keys()).sort();
  for (const k of keys) {
    const b = buckets.get(k)!;
    console.log(`${k}\tcount=${b.count}\tsample=${b.sample.join(',')}`);
  }
  console.log(`\ntotal rows (non-skipped) = ${rows.length}`);

  // 全库：判定为 / 的明细里，评审明确判定 vs 解析不出 的占比
  const overall = await queryRows<Record<string, unknown>>(
    `select
       count(*) filter (where status = 'failed')::int as api_failed,
       count(*) filter (where status <> 'failed' and coalesce(judge_output, '') = '')::int as empty_judge_output,
       count(*) filter (where status <> 'failed' and judge_verdict = '/')::int as judge_verdict_slash,
       count(*) filter (where status = 'parse_failed')::int as status_parse_failed,
       count(*) filter (where status <> 'failed' and judge_verdict is null and matched is null)::int as null_verdict
     from jotl97ayswo1_evaluation_run_items where status <> 'skipped'`
  );
  console.log('\n=== 全库 / 桶构成 ===');
  console.log(overall[0]);
  // 把 judge_verdict='/' 的历史明细喂给当前解析器，看它现在是否还认得
  const slash = await queryRows<Record<string, unknown>>(
    `select judge_output from jotl97ayswo1_evaluation_run_items
     where status <> 'failed' and judge_verdict = '/' and coalesce(judge_output, '') <> '' limit 2000`
  );
  const nowParsed = { same: 0, changed: 0, lost: 0 };
  const changedSamples: string[] = [];
  for (const r of slash) {
    const v = parseJudgeVerdict(String(r.judge_output));
    if (v.code === '/') nowParsed.same += 1;
    else if (v.code === null) { nowParsed.lost += 1; if (changedSamples.length < 3) changedSamples.push(`LOST: ${String(r.judge_output).slice(0, 160)}`); }
    else { nowParsed.changed += 1; if (changedSamples.length < 3) changedSamples.push(`CHANGED→${v.code}: ${String(r.judge_output).slice(0, 160)}`); }
  }
  console.log(`\njudge_verdict='/' 历史明细 ${slash.length} 条，用当前解析器重判：仍为 / ${nowParsed.same}，变成有结论 ${nowParsed.changed}，解析不出 ${nowParsed.lost}`);
  for (const s of changedSamples) console.log('  ' + s.replace(/\n/g, ' ⏎ '));
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
