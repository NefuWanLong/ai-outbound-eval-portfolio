/**
 * 生成模型可见字段开关回归测试（纯单元，不读写数据库）。
 * 核心保证：默认可见性下，original_text / expected_behavior / 标注等敏感字段绝不进入生成输入。
 */
import {
  buildGeneratorMessages,
  validateGeneratorFieldVisibility,
} from '../lib/run-utils';
import {
  DEFAULT_GENERATOR_FIELD_VISIBILITY,
  normalizeGeneratorFieldVisibility,
  describeGeneratorFieldVisibility,
  type GeneratorFieldVisibility,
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
  originalText: 'SENSITIVE-当前错的输出-物流已签收',
  expectedBehavior: 'SENSITIVE-期望输出-应查询物流并告知在途状态',
  problemTypes: ['SENSITIVE-问题类型-08'],
  severity: 'SENSITIVE-严重-高',
  labelComment: 'SENSITIVE-标注备注-答非所问',
  note: 'SENSITIVE-轮次备注-第 3 轮',
};

function vis(overrides: Partial<GeneratorFieldVisibility>): GeneratorFieldVisibility {
  return { ...DEFAULT_GENERATOR_FIELD_VISIBILITY, ...overrides };
}

async function main() {
  console.log('── 生成模型可见字段开关 ──');

  console.log('\n[1] 默认可见性：只给 messages + user_prompt');
  {
    const chat = buildGeneratorMessages(CASE_CONTENT, DEFAULT_GENERATOR_FIELD_VISIBILITY);
    const blob = JSON.stringify(chat);
    check('包含历史对话', blob.includes('你好，我想查一下订单') && blob.includes('好的，请提供订单号'));
    check('包含用户输入', blob.includes('订单号是 12345'));
    check('不含当前错的输出', !blob.includes('SENSITIVE-当前错的输出'));
    check('不含期望输出', !blob.includes('SENSITIVE-期望输出'));
    check('不含问题类型', !blob.includes('SENSITIVE-问题类型'));
    check('不含严重程度', !blob.includes('SENSITIVE-严重'));
    check('不含标注备注', !blob.includes('SENSITIVE-标注备注'));
    check('不含轮次备注', !blob.includes('SENSITIVE-轮次备注'));
    check('消息结构 = 2 轮历史 + 1 条用户', chat.length === 3 && chat[2].role === 'user');
  }

  console.log('\n[2] 打开敏感开关才可见（防泄漏可开关控制）');
  {
    const chat = buildGeneratorMessages(CASE_CONTENT, vis({ originalText: true, expectedBehavior: true }));
    const blob = JSON.stringify(chat);
    check('打开后含当前错的输出', blob.includes('SENSITIVE-当前错的输出'));
    check('打开后含期望输出', blob.includes('SENSITIVE-期望输出'));
    check('其余敏感字段仍隐藏', !blob.includes('SENSITIVE-标注备注') && !blob.includes('SENSITIVE-问题类型'));
  }

  console.log('\n[3] 标注类字段开关');
  {
    const chat = buildGeneratorMessages(CASE_CONTENT, vis({ problemTypes: true, severity: true, labelComment: true, note: true }));
    const blob = JSON.stringify(chat);
    check('问题类型可见', blob.includes('SENSITIVE-问题类型'));
    check('严重程度可见', blob.includes('SENSITIVE-严重'));
    check('标注备注可见', blob.includes('SENSITIVE-标注备注'));
    check('轮次备注可见', blob.includes('SENSITIVE-轮次备注'));
  }

  console.log('\n[4] 核心输入开关');
  {
    const noMessages = buildGeneratorMessages(CASE_CONTENT, vis({ messages: false }));
    check('隐藏历史对话后只剩用户消息', noMessages.length === 1 && noMessages[0].role === 'user');
    const noPrompt = buildGeneratorMessages(CASE_CONTENT, vis({ userPrompt: false }));
    check('隐藏用户输入后只剩历史对话', noPrompt.length === 2 && noPrompt.every((m) => m.role !== 'user' || !String(m.content).includes('订单号是 12345')));
  }

  console.log('\n[5] 校验与归一化');
  {
    check('全关被拒绝', validateGeneratorFieldVisibility(vis({ messages: false, userPrompt: false })) !== null);
    check('默认合法', validateGeneratorFieldVisibility(DEFAULT_GENERATOR_FIELD_VISIBILITY) === null);
    const norm = normalizeGeneratorFieldVisibility({ originalText: true, bogus: 1 });
    check('归一化合并部分配置', norm.originalText === true && norm.messages === true && norm.expectedBehavior === false);
    const fromNull = normalizeGeneratorFieldVisibility(null);
    check('null 回退默认', JSON.stringify(fromNull) === JSON.stringify(DEFAULT_GENERATOR_FIELD_VISIBILITY));
    const desc = describeGeneratorFieldVisibility(DEFAULT_GENERATOR_FIELD_VISIBILITY);
    check('描述可见/隐藏清单', desc.visible.length === 2 && desc.hidden.length === 6);
  }

  console.log(`\n结果: ${passed} 通过, ${failed} 失败`);
  if (failed > 0) process.exit(1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
