import { parseJudgeVerdict } from '../lib/run-utils';
const cases: Array<[string, string]> = [
  ['模型照抄格式（最危险）', 'score：1|0|-1|/\n结论：通过|不通过|无法判断|不可评测\n理由：≤60 字'],
  ['只输出 score:1', 'score：1'],
  ['只输出 score:0', 'score：0'],
  ['只输出 score:-1', 'score：-1'],
  ['只输出 score:/', 'score：/'],
  ['score:1 + 结论:通过', 'score：1\n结论：通过'],
  ['score:1 + 结论:不可评测', 'score：1\n结论：不可评测'],
];
for (const [n, t] of cases) {
  const r = parseJudgeVerdict(t);
  console.log(`${n.padEnd(22)} -> ${String(r.code)}`);
}
