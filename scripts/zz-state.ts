/** 只读：打印 model_settings 当前配置（Key 脱敏，只输出长度），用于页面操作前后的对比。绝不写库。 */
import { config } from 'dotenv';
import { Client } from 'pg';
config({ path: '.env.local', override: true });

type Ep = { id: string; name: string; baseUrl: string; apiKey?: string; models: unknown[]; isDefault?: boolean; rateLimitTier?: string; autoCreated?: boolean };
type Row = { base_url: string; api_key: string; custom_models: Array<{ id: string; name?: string; baseUrl?: string; apiKey?: string }>; disabled_models: unknown[]; model_categories: unknown; api_endpoints: Ep[] };

const keyLen = (k: unknown) => (typeof k === 'string' ? k.length : 0);

(async () => {
  const c = new Client({ connectionString: process.env.USER_POSTGRESQL_URL });
  await c.connect();
  const { rows } = await c.query<Row>(
    `select base_url, api_key, custom_models, disabled_models, model_categories, api_endpoints
       from jotl97ayswo1_model_settings where key = 'default'`
  );
  const r = rows[0];
  console.log('legacy.base_url     :', r.base_url);
  console.log('legacy.api_key len  :', keyLen(r.api_key));
  console.log('legacy.custom_models:', JSON.stringify((Array.isArray(r.custom_models) ? r.custom_models : []).map((m) => ({ id: m.id, name: m.name, baseUrl: m.baseUrl, keyLen: keyLen(m.apiKey) }))));
  console.log('disabled_models     :', JSON.stringify(r.disabled_models));
  console.log('model_categories    :', JSON.stringify(r.model_categories));
  console.log('api_endpoints       :');
  for (const ep of Array.isArray(r.api_endpoints) ? r.api_endpoints : []) {
    console.log(
      `  - id=${ep.id} name=${ep.name} default=${ep.isDefault === true} tier=${ep.rateLimitTier} autoCreated=${ep.autoCreated === true}\n` +
        `      baseUrl=${ep.baseUrl} keyLen=${keyLen(ep.apiKey)} models=${JSON.stringify(ep.models)}`
    );
  }
  await c.end();
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
