#!/usr/bin/env node
/**
 * 读取口径回归：resolveItemVerdict / resolveItemAiVerdict / summarizeRunItems
 *
 * 五态判定码：1 通过 / 0 不通过 / -1 无法判断 / / 无法评测 / ! 运行失败
 *   / = 评测按标准无法评测（评审判定不可评测 / 无可评对象），是结论
 *   ! = 评测没有跑通（生成 / 评测模型调用失败 / 评审无输出 / 解析失败），不是结论
 *
 * 核心场景：
 * - parse_failed 的历史数据（旧解析器写库时认不出评审输出），读取时必须用**当前解析器**重判
 * - 评审明确判「不可评测」≠ 运行失败；API 失败 ≠ 无法评测
 * - 评判对象为空（生成模型无输出 / case 无原始回复）= / 无法评测，不是运行失败
 */
import { resolveItemVerdict, resolveItemAiVerdict, summarizeRunItems } from '../lib/run-utils';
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

/** 线上真实样本：评审输出 {"verdict": "不可评测", "reason": "...", "evidence": {...}} */
const JUDGE_SAID_UNSCORABLE = JSON.stringify({
  verdict: '不可评测',
  reason: '用户本轮文本为「支付是萝卜」，标注备注指出「家长问的是直播还是录播」，这依赖于听录音纠正 ASR 错误。待评测模型只处理文本，无法确切推断出真实问题，故无法评测。',
  evidence: { anchor: '标注依赖录音纠正文本错误', extra: '' },
});

let failed = 0;
function check(label: string, got: unknown, expect: unknown) {
  const ok = got === expect;
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label} => ${JSON.stringify(got)} (expect ${JSON.stringify(expect)})`);
}

// ---- 1. parse_failed 重判救回（解析器升级后历史数据按新口径显示）----
{
  const r1 = resolveItemVerdict({ status: 'parse_failed', judge_output: PSEUDO_JSON_MINUS_1, judge_verdict: '!', matched: null, generator_output: '有输出' });
  check('parse_failed + 伪JSON -1 → 重判 -1', r1.code, '-1' as VerdictCode);
  check('  matchedBy=judge', r1.matchedBy, 'judge');
  check('  unscorableReason=null', r1.unscorableReason, null);
  check('  runFailedReason=null', r1.runFailedReason, null);

  check('parse_failed + 伪JSON 1 → 1', resolveItemVerdict({ status: 'parse_failed', judge_output: PSEUDO_JSON_PASS, judge_verdict: '!', matched: null, generator_output: '有输出' }).code, '1');
  check('parse_failed + 伪JSON 0 → 0', resolveItemVerdict({ status: 'parse_failed', judge_output: PSEUDO_JSON_FAIL, judge_verdict: '!', matched: null, generator_output: '有输出' }).code, '0');

  // completed 数据行为不变：重判优先于入库值
  check('completed + 伪JSON -1 → -1', resolveItemVerdict({ status: 'completed', judge_output: PSEUDO_JSON_MINUS_1, judge_verdict: '/', matched: null }).code, '-1');
  check('completed + 无输出 + 入库 -1 → -1', resolveItemVerdict({ status: 'completed', judge_output: null, judge_verdict: '-1', matched: null }).code, '-1');
}

// ---- 2. `!` 运行失败：调用失败 ----
{
  const genFail = resolveItemVerdict({ status: 'failed', judge_output: null, judge_verdict: '!', matched: null, error_message: '第一步生成失败: Model API 400' });
  check('生成模型调用失败 → !', genFail.code, '!');
  check('  原因 = generator_api_failed', genFail.runFailedReason, 'generator_api_failed');
  check('  matchedBy=null（不是评审结论）', genFail.matchedBy, null);

  const judgeFail = resolveItemVerdict({ status: 'failed', judge_output: null, judge_verdict: '!', matched: null, error_message: '第二步评测失败: Model API 429', generator_output: '生成输出' });
  check('评测模型调用失败 → !', judgeFail.code, '!');
  check('  原因 = judge_api_failed', judgeFail.runFailedReason, 'judge_api_failed');

  // 历史 failed 行 judge_verdict 为 NULL（迁移前写入），同样按 status 短路
  const legacyFail = resolveItemVerdict({ status: 'failed', judge_output: null, judge_verdict: null, matched: null, error_message: '第二步评测失败: Model API 400' });
  check('历史 failed 行（judge_verdict NULL）→ !', legacyFail.code, '!');
  check('  原因 = judge_api_failed', legacyFail.runFailedReason, 'judge_api_failed');

  // failed 始终短路为 !，即使残留了 judge_output
  check('failed + 有输出 → !（调用失败不重判）', resolveItemVerdict({ status: 'failed', judge_output: PSEUDO_JSON_PASS, judge_verdict: null, matched: null }).code, '!');
}

// ---- 3. `!` 运行失败：评审无输出 / 解析失败 ----
{
  const emptyOut = resolveItemVerdict({ status: 'parse_failed', judge_output: '', judge_verdict: '!', matched: null, generator_output: '生成有输出' });
  check('评审输出为空 → !', emptyOut.code, '!');
  check('  原因 = judge_empty_output', emptyOut.runFailedReason, 'judge_empty_output');
  check('  unscorableReason=null', emptyOut.unscorableReason, null);

  const nullOut = resolveItemVerdict({ status: 'parse_failed', judge_output: null, judge_verdict: '!', matched: null, generator_output: '生成有输出' });
  check('评审输出 NULL → !', nullOut.code, '!');
  check('  原因 = judge_empty_output', nullOut.runFailedReason, 'judge_empty_output');

  const realParseFail = resolveItemVerdict({ status: 'completed', judge_output: '模型输出了一些无法解析的内容', judge_verdict: null, matched: null, generator_output: '生成有输出' });
  check('评审有输出但解析不出 → !', realParseFail.code, '!');
  check('  原因 = parse_failed', realParseFail.runFailedReason, 'parse_failed');

  // 入库值是 / 但当前解析器认不出、且评判对象非空 → 不再是 /：按输出有无区分
  const legacySlashWithOutput = resolveItemVerdict({ status: 'parse_failed', judge_output: '一些认不出的文本', judge_verdict: '/', matched: null, generator_output: '生成有输出' });
  check('入库 / + 评审有输出 + 解析不出 → !', legacySlashWithOutput.code, '!');
  check('  原因 = parse_failed', legacySlashWithOutput.runFailedReason, 'parse_failed');
}

// ---- 4. `/` 无法评测：评审判定 ----
{
  const judgeSlash = resolveItemVerdict({ status: 'completed', judge_output: JUDGE_SAID_UNSCORABLE, judge_verdict: '/', matched: null, generator_output: '生成有输出' });
  check('评审明确判「不可评测」→ /', judgeSlash.code, '/');
  check('  原因 = judge（评审判定，不是失败）', judgeSlash.unscorableReason, 'judge');
  check('  runFailedReason=null', judgeSlash.runFailedReason, null);
  check('  matchedBy = judge（是评审结论）', judgeSlash.matchedBy, 'judge');

  check('整段输出「无法评测」→ / judge', resolveItemVerdict({ status: 'completed', judge_output: '无法评测', judge_verdict: '/', matched: null, generator_output: 'x' }).unscorableReason, 'judge');
}

// ---- 5. `/` 无法评测：无可评对象（生成模型无输出 / case 无原始回复）----
{
  // 经过生成模型，生成输出为空
  const genEmpty = resolveItemVerdict({ status: 'parse_failed', judge_output: '', judge_verdict: '!', matched: null, generator_output: '', use_generator: true }, { useGenerator: true });
  check('生成模型无输出 + 评审无输出 → /', genEmpty.code, '/');
  check('  原因 = no_eval_target', genEmpty.unscorableReason, 'no_eval_target');
  check('  runFailedReason=null', genEmpty.runFailedReason, null);

  // 生成输出为空白字符
  const genBlank = resolveItemVerdict({ status: 'parse_failed', judge_output: null, judge_verdict: '!', matched: null, generator_output: '   \n ' }, { useGenerator: true });
  check('生成模型输出空白 → /', genBlank.code, '/');
  check('  原因 = no_eval_target', genBlank.unscorableReason, 'no_eval_target');

  // generator_output 为 NULL 时回退 raw_model_output
  const rawEmpty = resolveItemVerdict({ status: 'parse_failed', judge_output: '', judge_verdict: '!', matched: null, generator_output: null, raw_model_output: '' }, { useGenerator: true });
  check('generator_output NULL + raw_model_output 空 → /', rawEmpty.code, '/');
  check('  原因 = no_eval_target', rawEmpty.unscorableReason, 'no_eval_target');

  // 不经过生成模型，case 原始回复为空
  const noGen = resolveItemVerdict({ status: 'parse_failed', judge_output: '', judge_verdict: '!', matched: null, original_text: '', use_generator: false });
  check('直接评测 + case 原始回复为空 → /', noGen.code, '/');
  check('  原因 = no_eval_target', noGen.unscorableReason, 'no_eval_target');

  // 不经过生成模型，case 原始回复非空 → 仍是运行失败
  const noGenWithText = resolveItemVerdict({ status: 'parse_failed', judge_output: '', judge_verdict: '!', matched: null, original_text: '有回复', use_generator: false });
  check('直接评测 + case 有回复 + 评审无输出 → !', noGenWithText.code, '!');
  check('  原因 = judge_empty_output', noGenWithText.runFailedReason, 'judge_empty_output');

  // 评判对象为空，但评审居然给出了 1 / 0 → 评审结论优先（解析出判定码在第 2 步就返回）
  const judgeDecisiveOnEmpty = resolveItemVerdict({ status: 'completed', judge_output: '{"verdict": 1}', judge_verdict: '1', matched: true, generator_output: '', use_generator: true });
  check('评判对象为空 + 评审给出 1 → 1（评审结论优先）', judgeDecisiveOnEmpty.code, '1');

  // 评判对象为空 + 评审说不可评测 → judge（评审结论优先于 no_eval_target）
  const judgeUnscorableOnEmpty = resolveItemVerdict({ status: 'completed', judge_output: '{"verdict": "/"}', judge_verdict: '/', matched: null, generator_output: '', use_generator: true });
  check('评判对象为空 + 评审判不可评测 → / judge', judgeUnscorableOnEmpty.unscorableReason, 'judge');
}

// ---- 6. 其他 ----
{
  const passItem = resolveItemVerdict({ status: 'completed', judge_output: '{"verdict": 1}', judge_verdict: '1', matched: true });
  check('1 通过的 unscorableReason = null', passItem.unscorableReason, null);
  check('1 通过的 runFailedReason = null', passItem.runFailedReason, null);
  check('-1 的 runFailedReason = null', resolveItemVerdict({ status: 'completed', judge_output: '{"verdict": -1}', judge_verdict: '-1', matched: null }).runFailedReason, null);

  // 人工核验优先：人工把一条运行失败的 case 改判为 0
  const manual = resolveItemVerdict({ status: 'failed', judge_output: null, judge_verdict: '!', matched: null, manual_verdict: '0' });
  check('人工核验优先于 !', manual.code, '0');
  check('  matchedBy=manual', manual.matchedBy, 'manual');

  // resolveItemAiVerdict 不看人工
  const aiOnly = resolveItemAiVerdict({ status: 'failed', judge_output: null, judge_verdict: '!', matched: null, manual_verdict: '0' });
  check('resolveItemAiVerdict 忽略人工核验', aiOnly.code, '!');
}

// ---- 7. summarizeRunItems：五态归桶 + 不变式 ----
{
  const rows = [
    { status: 'completed', judge_output: '{"verdict": 1}', judge_verdict: '1', matched: true, generator_output: 'x' }, // → 1
    { status: 'parse_failed', judge_output: PSEUDO_JSON_PASS, judge_verdict: '!', matched: null, generator_output: 'x' }, // → 1（重判救回）
    { status: 'completed', judge_output: '{"verdict": 0}', judge_verdict: '0', matched: false, generator_output: 'x' }, // → 0
    { status: 'parse_failed', judge_output: PSEUDO_JSON_MINUS_1, judge_verdict: '!', matched: null, generator_output: 'x' }, // → -1（重判救回）
    { status: 'completed', judge_output: JUDGE_SAID_UNSCORABLE, judge_verdict: '/', matched: null, generator_output: 'x' }, // → / judge
    { status: 'completed', judge_output: '无法评测', judge_verdict: '/', matched: null, generator_output: 'x' }, // → / judge
    { status: 'parse_failed', judge_output: '', judge_verdict: '!', matched: null, generator_output: '' }, // → / no_eval_target
    { status: 'failed', judge_output: null, judge_verdict: '!', matched: null, error_message: '第一步生成失败: x' }, // → ! generator_api_failed
    { status: 'failed', judge_output: null, judge_verdict: null, matched: null, error_message: '第二步评测失败: 429', generator_output: 'x' }, // → ! judge_api_failed
    { status: 'parse_failed', judge_output: '', judge_verdict: '!', matched: null, generator_output: 'x' }, // → ! judge_empty_output
    { status: 'parse_failed', judge_output: null, judge_verdict: '!', matched: null, generator_output: 'x' }, // → ! judge_empty_output
    { status: 'completed', judge_output: '这段话完全没有任何判定信息', judge_verdict: null, matched: null, generator_output: 'x' }, // → ! parse_failed
    { status: 'skipped', judge_output: null, judge_verdict: null, matched: null }, // → skipped
  ];
  const s = summarizeRunItems(rows, { useGenerator: true });
  check('summary matched(1)', s.matchedCases, 2);
  check('summary mismatched(0)', s.mismatchedCases, 1);
  check('summary undecided(-1)', s.undecidedCases, 1);
  check('summary unscorable(/)', s.unscorableCases, 3);
  check('  judgeUnscorable', s.judgeUnscorableCases, 2);
  check('  noEvalTarget', s.noEvalTargetCases, 1);
  check('summary runFailed(!)', s.runFailedCases, 5);
  check('  generatorApiFailed', s.generatorApiFailedCases, 1);
  check('  judgeApiFailed', s.judgeApiFailedCases, 1);
  check('  judgeEmptyOutput', s.judgeEmptyOutputCases, 2);
  check('  parseFailed', s.parseFailedCases, 1);
  check('  apiFailed（兼容字段）= 生成失败 + 评测失败', s.apiFailedCases, 2);
  check('summary skipped', s.skippedItems, 1);
  check('summary actualCases = 1+0+-1+/+!', s.actualCases, s.matchedCases + s.mismatchedCases + s.undecidedCases + s.unscorableCases + s.runFailedCases);
  check('summary actualCases = 12（13 行去掉 1 条 skipped）', s.actualCases, 12);
  check('summary accuracy 不受 / ! 影响', s.accuracy, 2 / 3);

  // 全是运行失败的 run：通过率为 null，而不是 0
  const allFailed = summarizeRunItems([
    { status: 'failed', judge_output: null, judge_verdict: '!', matched: null, error_message: '第二步评测失败: 429', generator_output: 'x' },
  ]);
  check('全失败 run accuracy=null', allFailed.accuracy, null);
  check('全失败 run runFailed=1', allFailed.runFailedCases, 1);
  check('全失败 run unscorable=0', allFailed.unscorableCases, 0);

  // 直接评测（不经过生成模型）且 case 无原始回复
  const direct = summarizeRunItems([
    { status: 'parse_failed', judge_output: '', judge_verdict: '!', matched: null, original_text: '' },
  ], { useGenerator: false });
  check('直接评测无原始回复 → unscorable=1', direct.unscorableCases, 1);
  check('  noEvalTarget=1', direct.noEvalTargetCases, 1);
  check('  runFailed=0', direct.runFailedCases, 0);
}

if (failed > 0) {
  console.error(`❌ ${failed} 个用例失败`);
  process.exit(1);
}
console.log('✅ 全部用例通过');
