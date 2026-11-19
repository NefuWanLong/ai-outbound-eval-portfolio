import { config } from 'dotenv';
config({ path: '/workspace/jotl97ayswo1/.env.local' });
import { getModelApiSettings, normalizeBaseUrl } from '../lib/model-gateway';
import { JUDGE_PROMPT_TEMPLATE } from '../lib/prompt-templates';

const N = Number(process.argv[2] || 12);
const MODEL = process.argv[3] || 'model-glm-5.3';

async function main() {
  const s = await getModelApiSettings(true);
  const url = `${normalizeBaseUrl(s.baseUrl)}/chat/completions`;

  const one = async (i: number) => {
    const t0 = Date.now();
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.apiKey}` },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: 'system', content: JUDGE_PROMPT_TEMPLATE },
          { role: 'user', content: `输入：用户说“帮我改一下这个方案”。\n模型输出：好的，我来帮你修改方案 ${i}。\n期望：礼貌且具体。` },
        ],
        temperature: 0,
        max_tokens: 4096,
      }),
    });
    const ms = Date.now() - t0;
    if (!res.ok) {
      const text = await res.text();
      return { i, status: res.status, ms, retryAfter: res.headers.get('retry-after'), err: text.slice(0, 160) };
    }
    const json: any = await res.json();
    const content = json.choices?.[0]?.message?.content || '';
    return {
      i, status: res.status, ms,
      finish: json.choices?.[0]?.finish_reason,
      contentLen: content.length,
      reasoningLen: (json.choices?.[0]?.message?.reasoning_content || '').length,
      completion: json.usage?.completion_tokens,
    };
  };

  const results = await Promise.all(Array.from({ length: N }, (_, i) => one(i)));
  for (const r of results) console.log(JSON.stringify(r));
  const ok = results.filter((r) => r.status === 200).length;
  const empty = results.filter((r) => r.status === 200 && (r as any).contentLen === 0).length;
  const limited = results.filter((r) => r.status === 429).length;
  console.log(`\nsummary: total=${N} ok=${ok} emptyContent=${empty} rateLimited=${limited}`);
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
