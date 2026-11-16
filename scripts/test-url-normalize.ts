// 自测 normalizeBaseUrl：验证完整端点 / 裸域名 / 版本段的归一化结果
import { normalizeBaseUrl } from '../lib/model-gateway';

const cases: Array<[string, string, string]> = [
  // [输入, 期望 base, 期望 chat URL]
  ['https://model.zhenguanyu.com', 'https://model.zhenguanyu.com/v1', 'https://model.zhenguanyu.com/v1/chat/completions'],
  ['https://model.zhenguanyu.com/v1', 'https://model.zhenguanyu.com/v1', 'https://model.zhenguanyu.com/v1/chat/completions'],
  ['https://model.zhenguanyu.com/', 'https://model.zhenguanyu.com/v1', 'https://model.zhenguanyu.com/v1/chat/completions'],
  // 用户报错场景：完整端点填进 Base URL，不应再拼 /v1
  [
    'https://host/api/nlp-llm-pro-vision-server/v1/chat/completions',
    'https://host/api/nlp-llm-pro-vision-server/v1',
    'https://host/api/nlp-llm-pro-vision-server/v1/chat/completions',
  ],
  [
    'https://host/api/nlp-llm-pro-vision-server/v1/chat/completions/',
    'https://host/api/nlp-llm-pro-vision-server/v1',
    'https://host/api/nlp-llm-pro-vision-server/v1/chat/completions',
  ],
  // 裸网关路径：自动补 /v1
  [
    'https://host/api/nlp-llm-pro-vision-server',
    'https://host/api/nlp-llm-pro-vision-server/v1',
    'https://host/api/nlp-llm-pro-vision-server/v1/chat/completions',
  ],
  // 非 /v1 版本段：原样使用，不追加
  ['https://host/llm/v2', 'https://host/llm/v2', 'https://host/llm/v2/chat/completions'],
  ['https://host/llm/v2/chat/completions', 'https://host/llm/v2', 'https://host/llm/v2/chat/completions'],
  // 其他端点后缀
  ['https://host/v1/messages', 'https://host/v1', 'https://host/v1/chat/completions'],
  ['', 'https://model.zhenguanyu.com/v1', 'https://model.zhenguanyu.com/v1/chat/completions'],
];

let failed = 0;
for (const [input, expectBase, expectChat] of cases) {
  const base = normalizeBaseUrl(input);
  const chat = `${base}/chat/completions`;
  const models = `${base}/models`;
  const ok = base === expectBase && chat === expectChat;
  if (!ok) failed += 1;
  console.log(
    `${ok ? 'PASS' : 'FAIL'} input=${JSON.stringify(input)}\n     base=${base} (expect ${expectBase})\n     chat=${chat}\n     models=${models}`
  );
}

if (failed > 0) {
  console.error(`\n${failed} case(s) failed`);
  process.exit(1);
}
console.log(`\nAll ${cases.length} cases passed`);
