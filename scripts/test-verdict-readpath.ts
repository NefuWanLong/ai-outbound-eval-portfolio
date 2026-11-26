#!/usr/bin/env node
/**
 * 读取口径回归：resolveItemVerdict / summarizeRunItems
 *
 * 核心场景：parse_failed 的历史数据（旧解析器写库时认不出评审输出），
 * 读取时必须用**当前解析器**重判——解析器升级（补词表、兼容伪 JSON）后
 * 应能救回这批数据，而不是被 status 短路成「/ 无法评测」。
 */
import { resolveItemVerdict, summarizeRunItems } from '../lib/run-utils';
import type { VerdictCode } from '../lib/verdict';

/** 伪 JSON：键带引号、值不带引号，整体不是合法 JSON（旧解析器认不出 → parse_failed 入库） */
const PSEUDO_JSON_MINUS_1 = `"verdict": -1
"标签": 无法判断
"理由": 期望输出与标注备注互相矛盾，无法据文本判定`;

const PSEUDO_JSON_PASS = `"verdict": 1
"标签": 通过
"理由": 话术合规`;

const PSEUDO_JSON_FAIL = `"verdict": 0
"标签": 有问题
"理由": 答非所问`;

let failed = 0;
function check(label: string, got: unknown, expect: unknown) {
  const ok = got === expect;
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} => ${JSON.stringify(got)} (expect ${JSON.stringify(expect)})`);
}

// ---- resolveItemVerdict：parse_failed 重判救回 ----
{
  // 1) 核心：parse_failed + 伪 JSON verdict: -1 → 当前解析器应判 -1（不再是 /）
  const r1 = resolveItemVerdict({ status: 'parse_failed', judge_output: PSEUDO_JSON_MINUS_1, judge_verdict: '/', matched: null });
  check('parse_failed + 伪JSON -1 → 重判 -1', r1.code, '-1' as VerdictCode);
  check('  matchedBy=judge', r1.matchedBy, 'judge');

  // 2) parse_failed + 伪 JSON 通过/不通过 同样救回
  check('parse_failed + 伪JSON 1 → 1', resolveItemVerdict({ status: 'parse_failed', judge_output: PSEUDO_JSON_PASS, judge_verdict: '/', matched: null }).code, '1');
  check('parse_failed + 伪JSON 0 → 0', resolveItemVerdict({ status: 'parse_failed', judge_output: PSEUDO_JSON_FAIL, judge_verdict: '/', matched: null }).code, '0');

  // 3) parse_failed + 当前解析器仍认不出 → 保持 / 无法评测
  check('parse_failed + 无评审输出 → /', resolveItemVerdict({ status: 'parse_failed', judge_output: null, judge_verdict: '/', matched: null }).code, '/');
  check('parse_failed + 乱文本 → /', resolveItemVerdict({ status: 'parse_failed', judge_output: '模型输出了一些无法解析的内容', judge_verdict: '/', matched: null }).code, '/');

  // 4) failed（API 失败）始终短路为 /，即使残留了 judge_output
  check('failed + 有输出 → /（API 失败不重判）', resolveItemVerdict({ status: 'failed', judge_output: PSEUDO_JSON_PASS, judge_verdict: null, matched: null }).code, '/');

  // 5) completed 数据行为不变：重判优先于入库值
  check('completed + 伪JSON -1 → -1', resolveItemVerdict({ status: 'completed', judge_output: PSEUDO_JSON_MINUS_1, judge_verdict: '/', matched: null }).code, '-1');
  check('completed + 无输出 + 入库 -1 → -1', resolveItemVerdict({ status: 'completed', judge_output: null, judge_verdict: '-1', matched: null }).code, '-1');
  check('completed + 无任何结论 → /', resolveItemVerdict({ status: 'completed', judge_output: null, judge_verdict: null, matched: null }).code, '/');

  // 6) `/` 的原因拆分：评审明确判「不可评测」≠ 解析失败
  //    线上真实样本：评审输出 {"verdict": "不可评测", "reason": "...", "evidence": {...}}
  const JUDGE_SAID_UNSCORABLE = JSON.stringify({
    verdict: '不可评测',
    reason: '用户本轮文本为「支付是萝卜」，标注备注指出「家长问的是直播还是录播」，这依赖于听录音纠正 ASR 错误。待评测模型只处理文本，无法确切推断出真实问题，故无法评测。',
    evidence: { anchor: '标注依赖录音纠正文本错误', extra: '' },
  });
  const judgeSlash = resolveItemVerdict({ status: 'completed', judge_output: JUDGE_SAID_UNSCORABLE, judge_verdict: '/', matched: null });
  check('评审明确判「不可评测」→ /', judgeSlash.code, '/');
  check('  原因 = judge（评审判定，不是解析失败）', judgeSlash.unscorableReason, 'judge');
  check('  matchedBy = judge（是评审结论）', judgeSlash.matchedBy, 'judge');

  const emptyOut = resolveItemVerdict({ status: 'parse_failed', judge_output: '', judge_verdict: '/', matched: null });
  check('评审输出为空 → /', emptyOut.code, '/');
  check('  原因 = empty_output', emptyOut.unscorableReason, 'empty_output');

  const realParseFail = resolveItemVerdict({ status: 'completed', judge_output: '模型输出了一些无法解析的内容', judge_verdict: null, matched: null });
  check('评审有输出但解析不出 → /', realParseFail.code, '/');
  check('  原因 = parse_failed', realParseFail.unscorableReason, 'parse_failed');

  const apiFail = resolveItemVerdict({ status: 'failed', judge_output: null, judge_verdict: null, matched: null });
  check('API 失败 → /', apiFail.code, '/');
  check('  原因 = api_failed', apiFail.unscorableReason, 'api_failed');

  check('1 通过的 unscorableReason = null', resolveItemVerdict({ status: 'completed', judge_output: '{"verdict": 1}', judge_verdict: '1', matched: true }).unscorableReason, null);
}

// ---- summarizeRunItems：parse_failed 项重判后正确归桶 ----
{
  const rows = [
    { status: 'parse_failed', judge_output: PSEUDO_JSON_MINUS_1, judge_verdict: '/', matched: null }, // → -1
    { status: 'parse_failed', judge_output: PSEUDO_JSON_PASS, judge_verdict: '/', matched: null }, // → 1
    { status: 'parse_failed', judge_output: PSEUDO_JSON_FAIL, judge_verdict: '/', matched: null }, // → 0
    { status: 'parse_failed', judge_output: '无法解析的内容', judge_verdict: '/', matched: null }, // → /（重判不出 = parse_failed）
    { status: 'failed', judge_output: null, judge_verdict: null, matched: null }, // → apiFailed
    { status: 'skipped', judge_output: null, judge_verdict: null, matched: null }, // → skipped
    { status: 'completed', judge_output: '{"verdict": 1}', judge_verdict: '1', matched: true }, // → 1
  ];
  const s = summarizeRunItems(rows);
  check('summary undecided(-1)', s.undecidedCases, 1);
  check('summary matched(1)', s.matchedCases, 2);
  check('summary mismatched(0)', s.mismatchedCases, 1);
  check('summary parseFailed(/)', s.parseFailedCases, 1);
  check('summary apiFailed', s.apiFailedCases, 1);
  check('summary skipped', s.skippedItems, 1);
}

// ---- summarizeRunItems：`/` 按原因拆桶（截图场景：评审明确判「不可评测」却显示成「解析失败」）----
{
  const rows = [
    { status: 'completed', judge_output: '{"verdict": "不可评测", "reason": "x"}', judge_verdict: '/', matched: null }, // → judge
    { status: 'completed', judge_output: '{"verdict": "/"}', judge_verdict: '/', matched: null }, // → judge
    { status: 'completed', judge_output: '无法评测', judge_verdict: '/', matched: null }, // → judge
    { status: 'parse_failed', judge_output: '', judge_verdict: '/', matched: null }, // → empty_output
    { status: 'parse_failed', judge_output: null, judge_verdict: '/', matched: null }, // → empty_output
    { status: 'completed', judge_output: '这段话完全没有任何判定信息', judge_verdict: null, matched: null }, // → parse_failed
    { status: 'failed', judge_output: null, judge_verdict: null, matched: null }, // → api_failed
    { status: 'completed', judge_output: '{"verdict": 1}', judge_verdict: '1', matched: true }, // → 1
    { status: 'completed', judge_output: '{"verdict": -1}', judge_verdict: '-1', matched: null }, // → -1
  ];
  const s = summarizeRunItems(rows);
  check('split judgeUnscorable', s.judgeUnscorableCases, 3);
  check('split emptyOutput', s.emptyOutputCases, 2);
  check('split parseFailed（真正的解析失败只有 1 个）', s.parseFailedCases, 1);
  check('split apiFailed', s.apiFailedCases, 1);
  check('split unscorable = 四项之和', s.unscorableCases, s.judgeUnscorableCases + s.emptyOutputCases + s.parseFailedCases + s.apiFailedCases);
  check('split unscorable 总量', s.unscorableCases, 7);
  check('split actualCases', s.actualCases, 9);
  check('split accuracy 不受 / 影响', s.accuracy, 1);
}

if (failed > 0) {
  console.error(`❌ ${failed} 个用例失败`);
  process.exit(1);
}
console.log('✅ 全部用例通过');
