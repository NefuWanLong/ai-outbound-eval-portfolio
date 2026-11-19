import { config } from 'dotenv';
config({ path: '/workspace/jotl97ayswo1/.env.local' });
import { getModelApiSettings, normalizeBaseUrl } from '../lib/model-gateway';
import { JUDGE_PROMPT_TEMPLATE } from '../lib/prompt-templates';

const WAVES = Number(process.argv[2] || 3);
const PER_WAVE = Number(process.argv[3] || 12);
const MAX_TOKENS = Number(process.argv[4] || 4096);
const MODEL = process.argv[5] || 'model-glm-5.3';

async function main() {
  const s = await getModelApiSettings(true);
  const url = `${normalizeBaseUrl(s.baseUrl)}/chat/completions`;

  const one = async (i: number) => {
    const t0 = Date.now();
    try {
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
          max_tokens: MAX_TOKENS,
        }),
      });
      const ms = Date.now() - t0;
      if (!res.ok) {
        const text = await res.text();
        return { i, status: res.status, ms, err: text.slice(0, 120) };
      }
      const json: any = await res.json();
      const content = json.choices?.[0]?.message?.content || '';
      return { i, status: 200, ms, finish: json.choices?.[0]?.finish_reason, contentLen: content.length, completion: json.usage?.completion_tokens };
    } catch (e) {
      return { i, status: 'ERR', ms: Date.now() - t0, err: String(e).slice(0, 120) };
    }
  };

  let n = 0;
  for (let w = 0; w < WAVES; w++) {
    const t0 = Date.now();
    const results = await Promise.all(Array.from({ length: PER_WAVE }, () => one(n++)));
    const ok = results.filter((r) => r.status === 200).length;
    const empty = results.filter((r) => r.status === 200 && (r as any).contentLen === 0).length;
    const limited = results.filter((r) => r.status === 429).length;
    const other = results.filter((r) => r.status !== 200 && r.status !== 429).length;
    console.log(`wave ${w}: ok=${ok} empty=${empty} 429=${limited} other=${other} wall=${Date.now() - t0}ms`);
    for (const r of results) if (r.status !== 200 || (r as any).contentLen === 0) console.log('   ', JSON.stringify(r));
  }
  console.log(`\nmax_tokens=${MAX_TOKENS} model=${MODEL} total=${n}`);
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
