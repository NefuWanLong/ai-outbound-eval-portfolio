#!/usr/bin/env node
/**
 * 只读探针：验证「生成网关(nlp)」与「评测网关(model)」的 RPM 配额是否彼此独立。
 *
 * 做法：绕过应用限流器，向两个网关各打 N 个极短请求（小 max_tokens），
 * 统计 429 数量。
 * - 若配额独立：各自 35 < 60，应为 0 × 429
 * - 若配额共享：70 > 60，会出现 429
 */
import { config } from 'dotenv';
config({ path: '.env.local', override: true });

const N = 35;
const CONC = 15;

async function loadCfg() {
  const { Client } = await import('pg');
  const c = new Client({ connectionString: process.env.USER_POSTGRESQL_URL });
  await c.connect();
  const r = await c.query(
    `select base_url, api_key, custom_models from jotl97ayswo1_model_settings where key='default'`
  );
  await c.end();
  const row = r.rows[0];
  const customs = (row.custom_models || []) as Array<{ id: string; baseUrl?: string; apiKey?: string }>;
  return { globalBaseUrl: row.base_url as string, globalKey: row.api_key as string, customs };
}

/** 与 lib/model-gateway.ts 的 normalizeBaseUrl 一致：剥掉端点后缀/补齐版本段，再拼 /chat/completions */
function normalizeBaseUrl(configured: string) {
  const trimmed = (configured || '').trim().replace(/\/+$/, '');
  const lower = trimmed.toLowerCase();
  for (const suffix of ['/chat/completions', '/messages', '/completions', '/responses', '/embeddings']) {
    if (lower.endsWith(suffix)) return trimmed.slice(0, trimmed.length - suffix.length).replace(/\/+$/, '');
  }
  return /\/v\d+$/i.test(trimmed) ? trimmed : `${trimmed}/v1`;
}

async function burst(label: string, rawBaseUrl: string, apiKey: string, model: string) {
  const baseUrl = normalizeBaseUrl(rawBaseUrl);
  let ok = 0;
  let e429 = 0;
  let other = 0;
  const errors: string[] = [];
  let next = 0;

  async function one() {
    while (next < N) {
      next += 1;
      try {
        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: '回复一个字：好' }],
            temperature: 0,
            max_tokens: 8,
          }),
        });
        if (res.ok) ok += 1;
        else if (res.status === 429) { e429 += 1; errors.push(await res.text().then(t => t.slice(0, 120))); }
        else { other += 1; errors.push(`${res.status}: ${(await res.text()).slice(0, 120)}`); }
      } catch (e) {
        other += 1;
        errors.push(String(e).slice(0, 120));
      }
    }
  }

  const t0 = Date.now();
  await Promise.all(Array.from({ length: Math.min(CONC, N) }, one));
  const secs = ((Date.now() - t0) / 1000).toFixed(0);
  console.log(`[${label}] ${model} @ ${new URL(baseUrl).host} -> ok=${ok} 429=${e429} other=${other} in ${secs}s`);
  if (errors.length) console.log('   sample errors:', [...new Set(errors)].slice(0, 3));
  return { ok, e429, other };
}

(async () => {
  const { globalBaseUrl, globalKey, customs } = await loadCfg();
  const gen = customs.find((m) => m.id === 'ai-call');
  if (!gen) throw new Error('no ai-call custom model');
  const genBase = gen.baseUrl || globalBaseUrl;
  const genKey = gen.apiKey || globalKey;

  // 等 65s 让网关的滚动 60s 窗口彻底清空，避免上一次探针的请求污染结果
  console.log('waiting 65s for the gateway rolling window to clear...');
  await new Promise((r) => setTimeout(r, 65_000));

  console.log(`sending ${N} requests to EACH gateway simultaneously (total ${N * 2})...`);
  const [a, b] = await Promise.all([
    burst('生成网关', genBase, genKey, 'ai-call'),
    burst('评测网关', globalBaseUrl, globalKey, 'model-deepseek-v4.1-flash'),
  ]);
  console.log('\n结论:', a.e429 + b.e429 === 0 ? '两个网关配额彼此独立（可拆分限流桶）' : '存在共享配额迹象（不可盲目拆桶）');
})().catch((e) => { console.error(e); process.exit(1); });
