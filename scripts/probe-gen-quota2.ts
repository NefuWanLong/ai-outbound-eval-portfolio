#!/usr/bin/env node
/** 探针：nlp 网关高并发下的配额表现（更大总量 + 更高并发） */
import { config } from 'dotenv';
config({ path: '.env.local', override: true });
function norm(u: string) { const t=(u||'').trim().replace(/\/+$/,''); for (const s of ['/chat/completions','/messages','/completions','/responses','/embeddings']) if (t.toLowerCase().endsWith(s)) return t.slice(0,t.length-s.length).replace(/\/+$/,''); return /\/v\d+$/i.test(t)?t:`${t}/v1`; }
(async () => {
  const { Client } = await import('pg');
  const c = new Client({ connectionString: process.env.USER_POSTGRESQL_URL });
  await c.connect();
  const r = await c.query(`select base_url, api_key, custom_models from jotl97ayswo1_model_settings where key='default'`);
  await c.end();
  const row = r.rows[0];
  const gen = (row.custom_models||[]).find((m:any)=>m.id==='ai-call');
  const base = norm(gen.baseUrl || row.base_url), key = gen.apiKey || row.api_key;
  async function run(total:number, conc:number) {
    let ok=0,e429=0,other=0; let next=0; const s:string[]=[];
    async function w(){ while(next<total){ next++; try { const res=await fetch(`${base}/chat/completions`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${key}`},body:JSON.stringify({model:'ai-call',messages:[{role:'user',content:'回复一个字：好'}],temperature:0,max_tokens:8})}); if(res.ok)ok++; else if(res.status===429){e429++; if(s.length<2)s.push((await res.text()).slice(0,140));} else {other++; if(s.length<2)s.push(`${res.status} ${(await res.text()).slice(0,120)}`);} } catch(e){other++; if(s.length<2)s.push(String(e).slice(0,120));} } }
    const t0=Date.now(); await Promise.all(Array.from({length:conc},w));
    console.log(`total=${total} conc=${conc} -> ok=${ok} 429=${e429} other=${other} in ${((Date.now()-t0)/1000).toFixed(1)}s`);
    if(s.length) console.log('   ',s);
  }
  await run(200, 50);
  console.log('waiting 65s...'); await new Promise(r=>setTimeout(r,65000));
  await run(200, 100);
})().catch(e=>{console.error(e);process.exit(1);});
