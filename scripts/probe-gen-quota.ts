#!/usr/bin/env node
/**
 * 只读探针：找出「生成网关(nlp)」的 RPM 上限。
 * 分档递增并发/总量，观察何时出现 429。
 */
import { config } from 'dotenv';
config({ path: '.env.local', override: true });

function normalizeBaseUrl(configured: string) {
  const trimmed = (configured || '').trim().replace(/\/+$/, '');
  const lower = trimmed.toLowerCase();
  for (const suffix of ['/chat/completions', '/messages', '/completions', '/responses', '/embeddings']) {
    if (lower.endsWith(suffix)) return trimmed.slice(0, trimmed.length - suffix.length).replace(/\/+$/, '');
  }
  return /\/v\d+$/i.test(trimmed) ? trimmed : `${trimmed}/v1`;
}

async function loadCfg() {
  const { Client } = await import('pg');
  const c = new Client({ connectionString: process.env.USER_POSTGRESQL_URL });
  await c.connect();
  const r = await c.query(`select base_url, api_key, custom_models from jotl97ayswo1_model_settings where key='default'`);
  await c.end();
  const row = r.rows[0];
  const gen = (row.custom_models || []).find((m: any) => m.id === 'ai-call');
  return { baseUrl: normalizeBaseUrl(gen.baseUrl || row.base_url), apiKey: gen.apiKey || row.api_key };
}

async function run(baseUrl: string, apiKey: string, total: number, conc: number) {
  let ok = 0, e429 = 0, other = 0;
  const samples: string[] = [];
  let next = 0;
  async function worker() {
    while (next < total) {
      next += 1;
      try {
        const res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({ model: 'ai-call', messages: [{ role: 'user', content: '回复一个字：好' }], temperature: 0, max_tokens: 8 }),
        });
        if (res.ok) ok += 1;
        else if (res.status === 429) { e429 += 1; if (samples.length < 2) samples.push((await res.text()).slice(0, 140)); }
        else { other += 1; if (samples.length < 2) samples.push(`${res.status} ${(await res.text()).slice(0, 120)}`); }
      } catch (e) { other += 1; if (samples.length < 2) samples.push(String(e).slice(0, 120)); }
    }
  }
  const t0 = Date.now();
  await Promise.all(Array.from({ length: conc }, worker));
  console.log(`total=${total} conc=${conc} -> ok=${ok} 429=${e429} other=${other} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (samples.length) console.log('   ', samples);
  return { ok, e429, other };
}

(async () => {
  const { baseUrl, apiKey } = await loadCfg();
  console.log('nlp gateway:', new URL(baseUrl).host);
  // 分档：先 40（低于 60），休息后再 90（超过 60），看是否触发 429
  await run(baseUrl, apiKey, 40, 20);
  console.log('waiting 65s...');
  await new Promise((r) => setTimeout(r, 65_000));
  await run(baseUrl, apiKey, 90, 20);
})().catch((e) => { console.error(e); process.exit(1); });
