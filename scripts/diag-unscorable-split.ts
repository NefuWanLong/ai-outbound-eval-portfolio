import { config } from 'dotenv';
config({ path: '/workspace/jotl97ayswo1/.env.local' });
import { queryRows } from '../lib/db';
import { parseJudgeVerdict } from '../lib/run-utils';

// 诊断（只读）：如果把「运行失败」从「/ 无法评测」中拆出来，dev 库会怎样分布？
//   A 运行失败     : status = failed（生成 / 评审 API 调用失败，重试后仍失败）
//   B 评审判无法评测 : 评审模型明确输出「不可评测 / 无法评测 / /」
//   C 评判对象为空   : 未走生成模型时 case 没有原始回复；走生成模型时生成输出为空
//   D 解析失败      : 评审有输出但当前解析器解析不出判定码
async function main() {
  const rows = await queryRows<Record<string, unknown>>(
    `select i.run_id, i.case_id, i.status, i.judge_verdict, i.matched, i.judge_output, i.generator_output, i.error_message,
            r.use_generator
     from jotl97ayswo1_evaluation_run_items i
     join jotl97ayswo1_evaluation_runs r on r.id = i.run_id
     where i.status <> 'skipped'`
  );
  const buckets = new Map<string, number>();
  const samples = new Map<string, string[]>();
  const bump = (k: string, sample: string) => {
    buckets.set(k, (buckets.get(k) || 0) + 1);
    const a = samples.get(k) || [];
    if (a.length < 2) { a.push(sample); samples.set(k, a); }
  };
  for (const row of rows) {
    const status = String(row.status || '');
    const judgeOutput = row.judge_output ? String(row.judge_output) : '';
    const judgeVerdict = judgeOutput ? parseJudgeVerdict(judgeOutput) : null;
    const useGenerator = row.use_generator === true || row.use_generator === 'true';
    const genOutput = row.generator_output ? String(row.generator_output) : '';
    const err = String(row.error_message || '');
    const sample = `${String(row.run_id).slice(0, 8)}/${String(row.case_id).slice(0, 8)} status=${status} jv=${row.judge_verdict === null ? 'null' : String(row.judge_verdict)} gen_len=${genOutput.trim().length} judge_len=${judgeOutput.trim().length} err=${err.slice(0, 90).replace(/\n/g, ' ')}`;
    let key: string;
    if (status === 'failed') {
      key = err.startsWith('第一步') ? 'A1_failed: 生成 API 失败' : 'A2_failed: 评审 API 失败';
    } else if (judgeVerdict && judgeVerdict.code === '/') {
      key = 'B_judge_said_unscorable: 评审明确判无法评测';
    } else if (judgeVerdict && judgeVerdict.code !== null) {
      key = 'Z_decisive: 有结论（' + judgeVerdict.code + '）';
    } else if (!genOutput.trim()) {
      key = useGenerator ? 'C1_empty: 生成模型输出为空' : 'C2_empty: case 无原始回复（未走生成模型）';
    } else {
      key = judgeOutput.trim() ? 'D_parse_failed: 评审有输出但解析不出' : 'E_other: 评审输出为空但生成有输出';
    }
    bump(key, sample);
  }
  console.log('=== 明细分类（读时推导，共 ' + rows.length + ' 条非跳过明细） ===');
  Array.from(buckets.keys()).sort().forEach((k) => {
    console.log(`${k}\tcount=${buckets.get(k)}`);
    (samples.get(k) || []).forEach((s) => console.log(`    ${s}`));
  });
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
