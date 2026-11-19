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
}

// ---- summarizeRunItems：parse_failed 项重判后正确归桶 ----
{
  const rows = [
    { status: 'parse_failed', judge_output: PSEUDO_JSON_MINUS_1, judge_verdict: '/', matched: null }, // → -1
    { status: 'parse_failed', judge_output: PSEUDO_JSON_PASS, judge_verdict: '/', matched: null }, // → 1
    { status: 'parse_failed', judge_output: PSEUDO_JSON_FAIL, judge_verdict: '/', matched: null }, // → 0
    { status: 'parse_failed', judge_output: '无法解析的内容', judge_verdict: '/', matched: null }, // → /（重判不出）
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

if (failed > 0) {
  console.error(`❌ ${failed} 个用例失败`);
  process.exit(1);
}
console.log('✅ 全部用例通过');
