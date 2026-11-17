/**
 * 评测模型（第二步 judge）输入配置回归测试（纯单元，不读写数据库）。
 * 核心保证：
 * - 模型输出 = 唯一评判对象，恒定包含、不进可见性开关
 * - 默认只给「历史对话 + 用户输入」作参考，敏感字段默认不进 judge 输入
 * - 输入长度限制：超限先截参考区保模型输出区完整；输出区超限才截输出并加截断标记
 */
import {
  buildJudgeInput,
  validateJudgeFieldVisibility,
} from '../lib/run-utils';
import {
  DEFAULT_JUDGE_FIELD_VISIBILITY,
  DEFAULT_JUDGE_INPUT_MAX_CHARS,
  normalizeJudgeFieldVisibility,
  normalizeJudgeInputMaxChars,
  describeJudgeFieldVisibility,
  type JudgeFieldVisibility,
} from '../lib/prompt-eval-types';

let passed = 0;
let failed = 0;

function check(name: string, cond: boolean, detail?: string) {
  if (cond) {
    passed += 1;
    console.log(`  ✅ ${name}`);
  } else {
    failed += 1;
    console.log(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const CASE_CONTENT = {
  messages: [
    { role: 'user' as const, content: '你好，我想查一下订单' },
    { role: 'assistant' as const, content: '好的，请提供订单号' },
  ],
  userPrompt: '订单号是 12345，帮我看看物流',
  generatorOutput: 'GENERATOR-OUTPUT-物流已签收，请查收',
  originalText: 'SENSITIVE-当前错的输出-物流已签收',
  expectedBehavior: 'SENSITIVE-期望输出-应查询物流并告知在途状态',
  problemTypes: ['SENSITIVE-问题类型-08'],
  severity: 'SENSITIVE-严重-高',
  labelComment: 'SENSITIVE-标注备注-答非所问',
  note: 'SENSITIVE-轮次备注-第 3 轮',
};

function vis(overrides: Partial<JudgeFieldVisibility>): JudgeFieldVisibility {
  return { ...DEFAULT_JUDGE_FIELD_VISIBILITY, ...overrides };
}

function main() {
  console.log('── 评测模型输入配置 ──');

  console.log('\n[1] 默认可见性：参考 = messages + user_prompt，模型输出恒可见');
  {
    const text = buildJudgeInput(CASE_CONTENT);
    check('包含历史对话', text.includes('你好，我想查一下订单') && text.includes('好的，请提供订单号'));
    check('包含用户输入', text.includes('订单号是 12345'));
    check('包含模型输出（评判对象）', text.includes('GENERATOR-OUTPUT-物流已签收'));
    check('不含当前错的输出', !text.includes('SENSITIVE-当前错的输出'));
    check('不含期望输出', !text.includes('SENSITIVE-期望输出'));
    check('不含问题类型', !text.includes('SENSITIVE-问题类型'));
    check('不含严重程度', !text.includes('SENSITIVE-严重'));
    check('不含标注备注', !text.includes('SENSITIVE-标注备注'));
    check('不含轮次备注', !text.includes('SENSITIVE-轮次备注'));
    check('含参考区标题', text.includes('【输入（仅供参考，不作为评判对象）】'));
    check('含输出区标题', text.includes('【模型输出（唯一评判对象）】'));
  }

  console.log('\n[2] 模型输出恒可见：参考全关（仅留 userPrompt）也不丢输出');
  {
    const text = buildJudgeInput(CASE_CONTENT, vis({ messages: false }));
    check('不含历史对话', !text.includes('你好，我想查一下订单'));
    check('包含用户输入', text.includes('订单号是 12345'));
    check('模型输出仍在', text.includes('GENERATOR-OUTPUT-物流已签收'));
  }

  console.log('\n[3] 打开敏感开关才可见');
  {
    const text = buildJudgeInput(CASE_CONTENT, vis({ originalText: true, expectedBehavior: true }));
    check('打开后含当前错的输出', text.includes('SENSITIVE-当前错的输出'));
    check('打开后含期望输出', text.includes('SENSITIVE-期望输出'));
    check('其余敏感字段仍隐藏', !text.includes('SENSITIVE-标注备注') && !text.includes('SENSITIVE-问题类型'));
  }

  console.log('\n[4] 标注类字段开关');
  {
    const text = buildJudgeInput(CASE_CONTENT, vis({ problemTypes: true, severity: true, labelComment: true, note: true }));
    check('问题类型可见', text.includes('SENSITIVE-问题类型'));
    check('严重程度可见', text.includes('SENSITIVE-严重'));
    check('标注备注可见', text.includes('SENSITIVE-标注备注'));
    check('轮次备注可见', text.includes('SENSITIVE-轮次备注'));
    check('默认隐藏的 original_text 仍不可见', !text.includes('SENSITIVE-当前错的输出'));
  }

  console.log('\n[5] validateJudgeFieldVisibility：messages / userPrompt 至少开一个');
  {
    check('全开 = 有效', validateJudgeFieldVisibility(vis({})) === null);
    check('仅 messages = 有效', validateJudgeFieldVisibility(vis({ userPrompt: false })) === null);
    check('仅 userPrompt = 有效', validateJudgeFieldVisibility(vis({ messages: false })) === null);
    const err = validateJudgeFieldVisibility(vis({ messages: false, userPrompt: false }));
    check('两个都关 = 报错', typeof err === 'string' && err.includes('至少开启一个'));
  }

  console.log('\n[6] normalizeJudgeInputMaxChars');
  {
    check('null → 不限制', normalizeJudgeInputMaxChars(null) === null);
    check('undefined → 不限制', normalizeJudgeInputMaxChars(undefined) === null);
    check('0 → 不限制', normalizeJudgeInputMaxChars(0) === null);
    check('负数 → 不限制', normalizeJudgeInputMaxChars(-5) === null);
    check('空串 → 不限制', normalizeJudgeInputMaxChars('') === null);
    check('乱串 → 不限制', normalizeJudgeInputMaxChars('abc') === null);
    check('正整数原样', normalizeJudgeInputMaxChars(500) === 500);
    check('字符串数字可用', normalizeJudgeInputMaxChars('500') === 500);
    check('小数取整', normalizeJudgeInputMaxChars(1234.7) === 1234);
    check('默认值 = 不限制', DEFAULT_JUDGE_INPUT_MAX_CHARS === null);
  }

  console.log('\n[7] normalizeJudgeFieldVisibility：缺失/非法回退默认');
  {
    const n = normalizeJudgeFieldVisibility(null);
    check('null → 默认', JSON.stringify(n) === JSON.stringify(DEFAULT_JUDGE_FIELD_VISIBILITY));
    const p = normalizeJudgeFieldVisibility({ originalText: true, severity: 'yes', note: true });
    check('布尔字段生效', p.originalText === true && p.note === true);
    check('非法类型回退默认（severity 非布尔）', p.severity === DEFAULT_JUDGE_FIELD_VISIBILITY.severity);
    check('缺省字段回退默认', p.messages === true && p.userPrompt === true);
  }

  console.log('\n[8] describeJudgeFieldVisibility 汇总');
  {
    const d = describeJudgeFieldVisibility(vis({ originalText: true }));
    check('可见含当前错的输出', d.visible.includes('当前错的输出'));
    check('隐藏含期望输出', d.hidden.includes('期望输出'));
    check('可见含历史对话 + 用户输入', d.visible.includes('历史对话') && d.visible.includes('用户输入'));
  }

  console.log('\n[9] 输入长度限制：超限先截参考区、保模型输出完整');
  {
    const full = buildJudgeInput(CASE_CONTENT, vis({ originalText: true, expectedBehavior: true, problemTypes: true, severity: true, labelComment: true, note: true }));
    const limit = 300;
    const truncated = buildJudgeInput(CASE_CONTENT, vis({ originalText: true, expectedBehavior: true, problemTypes: true, severity: true, labelComment: true, note: true }), limit);
    check('未超限时不限制内容', full.includes('SENSITIVE-标注备注'));
    check('截断后总长 ≤ 上限', truncated.length <= limit, `len=${truncated.length}`);
    check('截断后模型输出区完整', truncated.includes('GENERATOR-OUTPUT-物流已签收') && truncated.includes('【模型输出（唯一评判对象）】'));
    check('含截断标记', truncated.includes('…（输入超长已截断）'));
  }

  console.log('\n[10] 长度限制：输出区超限才截输出');
  {
    const longOutput = { ...CASE_CONTENT, generatorOutput: 'X'.repeat(500) };
    const limit = 100;
    const text = buildJudgeInput(longOutput, DEFAULT_JUDGE_FIELD_VISIBILITY, limit);
    check('总长 ≤ 上限', text.length <= limit, `len=${text.length}`);
    check('含截断标记', text.includes('…（输入超长已截断）'));
    check('输出被截（不再 500 字符）', !text.includes('X'.repeat(200)));
  }

  console.log('\n[11] 长度限制：不超限原样返回');
  {
    const text = buildJudgeInput(CASE_CONTENT, DEFAULT_JUDGE_FIELD_VISIBILITY, 100000);
    check('内容完整', text.includes('GENERATOR-OUTPUT-物流已签收') && text.includes('订单号是 12345'));
    check('无截断标记', !text.includes('…（输入超长已截断）'));
    check('null = 不限制', buildJudgeInput(CASE_CONTENT, DEFAULT_JUDGE_FIELD_VISIBILITY, null) === buildJudgeInput(CASE_CONTENT, DEFAULT_JUDGE_FIELD_VISIBILITY));
    check('0 = 不限制', buildJudgeInput(CASE_CONTENT, DEFAULT_JUDGE_FIELD_VISIBILITY, 0) === buildJudgeInput(CASE_CONTENT, DEFAULT_JUDGE_FIELD_VISIBILITY));
  }

  console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
  if (failed > 0) process.exit(1);
}

main();
