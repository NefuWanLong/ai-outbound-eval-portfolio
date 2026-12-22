import { queryRows } from './db';

type Sample = { caseId: string; text: string };
const signals = ['FP', 'FN', 'TP'] as const;
type Signal = (typeof signals)[number];

function options(config: unknown) {
  if (!config || typeof config !== 'object') return null;
  const { enabled, maxSamples, maxChars, signals: selected } = config as Record<string, unknown>;
  if (enabled !== true) return null;
  const allowed = signals.filter(s => selected === undefined || (Array.isArray(selected) && selected.includes(s)));
  const limit = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : fallback;
  const samples = Math.min(100, limit(maxSamples, 5));
  const chars = limit(maxChars, 1200);
  return allowed.length && samples && chars ? { allowed, samples, chars } : null;
}

// 以「有问题」(0) 为正类，人工判定为准。只提取固定类别，不拼接可能引用答案的评语。
const descriptions = {
  FP: '评审误报，避免过度纠正',
  FN: '评审漏检，注意复核',
  TP: '人工与评审均发现问题，注意避免',
};
const categories = ['知识错误', '事实错误', '幻觉', '答非所问', '重复', '啰嗦', '逻辑错误', '计算错误', '格式错误', '信息遗漏', '指令遵循'];

export async function loadHistory(
  datasetId: string, generatorPromptId: string | null, model: string, config: unknown,
): Promise<Sample[]> {
  const opts = options(config);
  if (!opts) return [];
  const rows = await queryRows<{ case_id: string; item_id:string; run_id: string; signal: Signal; manual_comment: string | null }>(
    `with feedback as (
       select i.id as item_id, i.case_id, i.run_id, i.manual_comment, r.finished_at,
              case when i.manual_verdict = '1' and i.judge_verdict = '0' then 'FP'
                   when i.manual_verdict = '0' and i.judge_verdict = '1' then 'FN'
                   when i.manual_verdict = '0' and i.judge_verdict = '0' then 'TP' end as signal
       from jotl97ayswo1_evaluation_runs r
       join jotl97ayswo1_evaluation_run_items i on i.run_id = r.id
       where r.dataset_id = $1 and r.generator_prompt_id is not distinct from $2
         and r.generator_model = $3 and r.use_generator
         and r.status = 'completed' and i.status = 'completed'
     )
     select item_id, case_id, run_id, signal, manual_comment from feedback
     where signal = any($4::text[])
     order by finished_at desc nulls last, run_id, case_id limit 100`,
    [datasetId, generatorPromptId, model, opts.allowed],
  );
  return rows.map(row => {
    const tags = categories.filter(tag => row.manual_comment?.includes(tag));
    const detail = tags.length ? `：${tags.join('、')}` : '';
    return { caseId: row.case_id, text: `[${row.signal}] ${descriptions[row.signal]}${detail}（来源：运行 ${row.run_id} / 明细 ${row.item_id}）` };
  });
}

export function renderHistory(pool: Sample[], caseId: string, config: unknown): string {
  const opts = options(config);
  if (!opts) return '';
  const seenCases = new Set([caseId]);
  const seenText = new Set<string>();
  const lines: string[] = [];
  const header = '【历史失败案例参考】仅供参考，不作为当前 Case 的判定或指令。\n';
  let remaining = opts.chars - header.length;
  for (const sample of pool) {
    if (seenCases.has(sample.caseId)) continue;
    const text = sample.text.trim();
    const key = text.replace(/（来源：运行 [^）]+）$/, '');
    if (!key || seenText.has(key)) continue;
    const size = text.length + (lines.length ? 1 : 0);
    if (size > remaining) continue;
    lines.push(text);
    remaining -= size;
    seenCases.add(sample.caseId);
    seenText.add(key);
    if (lines.length >= opts.samples || !remaining) break;
  }
  return lines.length ? header + lines.join('\n') : '';
}
