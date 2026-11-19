import { config } from 'dotenv';
config({ path: '/workspace/jotl97ayswo1/.env.local' });
import { getModelApiSettings, normalizeBaseUrl } from '../lib/model-gateway';

async function main() {
  const s = await getModelApiSettings(true);
  console.log('baseUrl=', s.baseUrl, 'hasKey=', Boolean(s.apiKey));
  const url = `${normalizeBaseUrl(s.baseUrl)}/chat/completions`;

  const body = {
    model: 'model-glm-5.3',
    messages: [
      { role: 'system', content: '你是一个严格的评测助手。请只输出 JSON。' },
      { role: 'user', content: '请判断下面回答是否满足期望。期望：礼貌问候。回答：你好！很高兴见到你。\n只输出 {"verdict": 1, "reason": "..."}，其中 verdict 取 1/0/-1 之一。' },
    ],
    temperature: 0,
    max_tokens: 4096,
  };

  const t0 = Date.now();
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.apiKey}` },
    body: JSON.stringify(body),
  });
  console.log('status', res.status, 'ms', Date.now() - t0);
  console.log('headers retry-after=', res.headers.get('retry-after'));
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* noop */ }
  if (json) {
    const choice = json.choices?.[0];
    console.log('finish_reason=', choice?.finish_reason);
    console.log('usage=', JSON.stringify(json.usage));
    console.log('content_len=', (choice?.message?.content || '').length);
    console.log('reasoning_len=', (choice?.message?.reasoning_content || '').length);
    console.log('content_head=', (choice?.message?.content || '').slice(0, 300));
    console.log('reasoning_head=', (choice?.message?.reasoning_content || '').slice(0, 200));
  } else {
    console.log('RAW', text.slice(0, 800));
  }
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
