// 临时端到端自测（收尾删除）：原样重放 /models 页面的请求 payload，经真实的路由处理函数
//（guardAdmin → 参数校验 → 事务写入层 → 回读），只把「公司用户信息接口」换成 fetch 替身。
// ⚠️ 会临时改写 model_settings：开始前快照真实配置，结束（含失败）后严格还原快照。
// 跑法：pnpm exec tsx scripts/zz-e2e-models-page.ts
import { queryOne } from '../lib/db';
import { resetModelGatewayCache } from '../lib/model-gateway';
import { loadModelSettingsSnapshot, restoreModelSettingsSnapshot } from './_model-settings-snapshot';
import { GET as settingsGET, PUT as settingsPUT } from '../app/api/model-settings/route';
import { POST as testPOST } from '../app/api/model-settings/test/route';
import { GET as modelsGET } from '../app/api/models/route';

const USER_INFO_URL = 'https://www.zhenguanyu.com/api/home/v2/user/info';
const ADMIN_COOKIE = 'e2e-admin=1';
const VISITOR_COOKIE = 'e2e-visitor=1';

type Json = Record<string, any>;
type Ep = {
  id: string;
  name: string;
  baseUrl: string;
  apiKeyMasked: string;
  hasKey: boolean;
  models: Array<{ id: string; name?: string }>;
  isDefault: boolean;
  rateLimitTier: 'global' | 'dedicated';
};

let failed = 0;
function check(label: string, ok: boolean, detail?: unknown) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${label}`);
  if (!ok) {
    failed += 1;
    if (detail !== undefined) console.log('      ', typeof detail === 'string' ? detail : JSON.stringify(detail));
  }
}

/** 断言前置条件：不成立就直接中止（后面的步骤没有继续的意义），finally 里仍会还原配置 */
function must(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`前置条件不成立：${msg}`);
}

/** 脱敏：接入点只保留结构信息，绝不打印 Key 明文 */
function shape(eps: unknown): string {
  const list = Array.isArray(eps) ? eps : [];
  return JSON.stringify(
    list.map((ep) => ({
      id: ep.id,
      name: ep.name,
      baseUrl: ep.baseUrl,
      hasKey: ep.hasKey ?? Boolean(ep.apiKey),
      models: Array.isArray(ep.models) ? ep.models.map((m: { id: string; name?: string }) => (m.name ? `${m.id}(${m.name})` : m.id)) : [],
      isDefault: ep.isDefault === true,
      tier: ep.rateLimitTier,
    }))
  );
}

async function call(
  fn: (request: Request) => Promise<Response>,
  url: string,
  method: string,
  body?: unknown,
  cookie = ADMIN_COOKIE
) {
  const init: RequestInit = { method, headers: { 'Content-Type': 'application/json', Cookie: cookie } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await fn(new Request(url, init));
  let data: Json = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  return { status: res.status, data };
}

const put = (body: unknown, cookie?: string) =>
  call(settingsPUT, 'http://e2e.local/api/model-settings', 'PUT', body, cookie);
const getSettings = (cookie?: string) =>
  call(settingsGET, 'http://e2e.local/api/model-settings', 'GET', undefined, cookie);
const getModels = (qs = '') => call(modelsGET, `http://e2e.local/api/models${qs}`, 'GET');
const testConnection = (body: unknown) =>
  call(testPOST, 'http://e2e.local/api/model-settings/test', 'POST', body);

type StoredRow = {
  base_url: string;
  api_key: string;
  custom_models: unknown;
  disabled_models: unknown;
  model_categories: unknown;
  api_endpoints: unknown;
};

async function stored(): Promise<StoredRow> {
  const row = await queryOne<Record<string, unknown>>(
    `select base_url, api_key, custom_models, disabled_models, model_categories, api_endpoints
       from jotl97ayswo1_model_settings where key = 'default'`
  );
  return row as never;
}

async function main() {
  // ── fetch 替身：只接管「公司用户信息接口」，其余请求原样放行（网关 /models、测试连接要用真实外呼） ──
  const adminRow = await queryOne<Record<string, unknown>>(
    "select user_id, display_name from jotl97ayswo1_members where role = 'admin' order by created_at limit 1"
  );
  if (!adminRow) throw new Error('dev 库没有 admin 成员，无法做端到端');
  const adminLogin = String(adminRow.user_id);
  const adminReal = adminRow.display_name ? String(adminRow.display_name) : null;
  let loginName: string | null = adminLogin;
  let loginReal: string | null = adminReal;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url === USER_INFO_URL) {
      return new Response(JSON.stringify({ code: 0, data: { name: loginName, realName: loginReal } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return realFetch(input, init);
  }) as unknown as typeof fetch;

  const snap = await loadModelSettingsSnapshot();
  console.log('快照 api_endpoints（脱敏）:', shape(snap.apiEndpoints));
  try {
    resetModelGatewayCache();

    // ── 0. 鉴权：未登录 / 非成员一律拒绝，且不改动配置 ──
    console.log('0. 鉴权');
    const before0 = shape((await stored()).api_endpoints);
    const anonPut = await put({ apiEndpoints: [{ baseUrl: 'https://should-not-write.example/v1' }] }, '');
    check('未登录 PUT → 401', anonPut.status === 401, anonPut);
    const anonGet = await getSettings('');
    check('未登录 GET → 401', anonGet.status === 401, anonGet);
    loginName = 'e2e-not-a-member';
    loginReal = null;
    const visitorGet = await getSettings(VISITOR_COOKIE);
    check('已登录但非成员 GET → 403', visitorGet.status === 403, visitorGet);
    const visitorPut = await put({ apiEndpoints: [{ baseUrl: 'https://should-not-write.example/v1' }] }, VISITOR_COOKIE);
    check('已登录但非成员 PUT → 403', visitorPut.status === 403, visitorPut);
    loginName = adminLogin;
    loginReal = adminReal;
    check('被拒绝的请求没有改动配置', shape((await stored()).api_endpoints) === before0);

    // ── 页面加载：只发 GET ──
    const g0 = await getSettings();
    check('页面加载 GET /api/model-settings → 200', g0.status === 200, g0.data.error);
    const eps0: Ep[] = g0.data.apiEndpoints;
    check('GET 不下发任何明文 Key（只有脱敏值）', eps0.every((ep) => !('apiKey' in ep) && typeof ep.apiKeyMasked === 'string'));
    check('恰好一个默认接入点', eps0.filter((ep) => ep.isDefault).length === 1, shape(eps0));
    const defaultEpId = String(g0.data.defaultEndpointId || '');
    check('defaultEndpointId 指向默认接入点', eps0.find((ep) => ep.isDefault)?.id === defaultEpId);
    const legacyEp = eps0.find((ep) => ep.baseUrl.includes('nlp-llm-pro-vision-server'));
    must(legacyEp, 'dev 库里找不到 nlp 接入点，基线与预期不符');
    check('dev 真实配置：nlp 接入点下有手动模型 ai-call', legacyEp.models.some((m) => m.id === 'ai-call'), shape(eps0));
    const legacyEpId = legacyEp.id;
    const legacyModels = legacyEp.models.map((m) => ({ id: m.id, name: m.name }));

    const m0 = await getModels('?includeHidden=1');
    const modelsOk = Array.isArray(m0.data.models) && m0.data.models.every((m: Json) => typeof m.endpointId === 'string' && (m.source === 'manual' || m.source === 'discovered'));
    check('GET /api/models?includeHidden=1 → 200 且带 endpointId / source', m0.status === 200 && modelsOk, m0.data.error);
    const aiCall0 = m0.data.models.find((m: Json) => m.id === 'ai-call');
    check('ai-call 归属 nlp 接入点、来源 = 手动', aiCall0.endpointId === legacyEpId && aiCall0.source === 'manual', aiCall0);
    const defaultDiscovered = m0.data.models.filter((m: Json) => m.endpointId === defaultEpId && m.source === 'discovered');
    console.log('      默认接入点自动发现模型数:', defaultDiscovered.length, '| endpointErrors:', (m0.data.endpointErrors || []).length);
    // ── A. 接入点：添加 → 行内编辑 → 清 Key → 设默认 → 删除 ──
    console.log('A. 接入点');
    // A1 添加（页面 addEndpoint：{ apiEndpoints: [patch] }，patch = { baseUrl, name?, apiKey? }）
    const r1 = await put({ apiEndpoints: [{ baseUrl: 'https://e2e-a.example/v1', name: '端到端 A', apiKey: 'sk-e2e-a-000000' }] });
    check('A1 添加接入点 → 200', r1.status === 200, r1.data.error);
    let eps: Ep[] = r1.data.apiEndpoints;
    const added = eps.find((ep) => ep.baseUrl === 'https://e2e-a.example/v1');
    must(added, '新接入点没有出现在响应里');
    check(
      'A1 新接入点已入列（非默认、宽松档位、Key 已保存且只下发脱敏值）',
      !added.isDefault && added.rateLimitTier === 'dedicated' && added.hasKey === true && added.apiKeyMasked.includes('****'),
      shape(eps)
    );
    check('A1 响应里没有明文 Key', !JSON.stringify(r1.data).includes('sk-e2e-a-000000'));
    const aId = added.id;
    check('A1 添加后默认接入点不变', eps.find((ep) => ep.isDefault)?.id === defaultEpId);

    // A2 只填地址添加：地址补 /v1、名称按地址派生、未配置 Key
    const r2 = await put({ apiEndpoints: [{ baseUrl: 'https://e2e-b.example' }] });
    check('A2 只填地址添加接入点 → 200', r2.status === 200, r2.data.error);
    eps = r2.data.apiEndpoints;
    const b = eps.find((ep) => ep.baseUrl === 'https://e2e-b.example/v1');
    must(b, '只填地址的接入点没有出现在响应里');
    check('A2 地址自动补 /v1、名称按地址派生、未配置 Key', b.name.includes('e2e-b.example') && b.hasKey === false, shape(eps));
    const bId = b.id;

    // A3 行内编辑（页面 saveEndpoint：只带改动字段 + id）
    const r3 = await put({ apiEndpoints: [{ id: bId, name: '端到端 B', rateLimitTier: 'global' }] });
    check('A3 改名称 + 档位 → 200', r3.status === 200, r3.data.error);
    eps = r3.data.apiEndpoints;
    const b2 = eps.find((ep) => ep.id === bId);
    const legacyNow = eps.find((ep) => ep.id === legacyEpId);
    must(b2 && legacyNow, '接入点在行内编辑后丢失');
    check('A3 名称 / 档位已生效，地址保持', b2.name === '端到端 B' && b2.rateLimitTier === 'global' && b2.baseUrl === 'https://e2e-b.example/v1', shape(eps));
    check('A3 其它接入点（含 Key 与手动模型）不受影响', eps.find((ep) => ep.id === aId)?.hasKey === true && legacyNow.models.length === legacyModels.length);
    // ── B. 接入点：改地址 / 换 Key / 清 Key / 设默认 / 删除 ──
    console.log('B. 接入点编辑');
    // B1 改地址（页面 saveEndpoint：{ id, baseUrl }）。e2e-b 改成带尾斜杠，验证归一化
    const r4 = await put({ apiEndpoints: [{ id: bId, baseUrl: 'https://e2e-b2.example/v1/' }] });
    check('B1 改地址 → 200', r4.status === 200, r4.data.error);
    const b3 = r4.data.apiEndpoints.find((ep: Ep) => ep.id === bId);
    check('B1 地址已归一化（去掉尾斜杠）', b3?.baseUrl === 'https://e2e-b2.example/v1', b3?.baseUrl);

    // B2 换 Key：只提交 apiKey（页面：行内 Key 输入框填了新值才会带上）
    const r5 = await put({ apiEndpoints: [{ id: bId, apiKey: 'sk-e2e-b-111111' }] });
    const b4 = r5.data.apiEndpoints.find((ep: Ep) => ep.id === bId);
    check('B2 换 Key → 200、hasKey = true、脱敏', r5.status === 200 && b4?.hasKey === true && b4?.apiKeyMasked.includes('****'), shape(r5.data.apiEndpoints));
    check('B2 响应里没有明文 Key', !JSON.stringify(r5.data).includes('sk-e2e-b-111111'));
    const rowB = await stored();
    const storedB = (rowB.api_endpoints as Array<{ id: string; apiKey?: string }>).find((ep) => ep.id === bId);
    check('B2 库里存的是新 Key（长度一致，不打印明文）', storedB?.apiKey === 'sk-e2e-b-111111');

    // B3 不带 apiKey 的保存不会清掉已存的 Key（增量保存的关键保证）
    const r6 = await put({ apiEndpoints: [{ id: bId, name: '端到端 B 改名' }] });
    const rowB2 = await stored();
    const storedB2 = (rowB2.api_endpoints as Array<{ id: string; apiKey?: string; name: string }>).find((ep) => ep.id === bId);
    check('B3 只改名不会清掉 Key', r6.status === 200 && storedB2?.apiKey === 'sk-e2e-b-111111' && storedB2?.name === '端到端 B 改名');

    // B4 清 Key（页面 clearEndpointKey：{ id, apiKey: '' }）
    const r7 = await put({ apiEndpoints: [{ id: bId, apiKey: '' }] });
    const b5 = r7.data.apiEndpoints.find((ep: Ep) => ep.id === bId);
    check('B4 清除 Key → hasKey = false', r7.status === 200 && b5?.hasKey === false && b5?.apiKeyMasked === '');

    // B5 设为默认（页面 setDefaultEndpoint：{ id, isDefault: true }）
    const r8 = await put({ apiEndpoints: [{ id: bId, isDefault: true }] });
    const defaultAfterB5 = r8.data.apiEndpoints.filter((ep: Ep) => ep.isDefault);
    check('B5 设为默认 → 恰好一个默认且是它', r8.status === 200 && defaultAfterB5.length === 1 && defaultAfterB5[0].id === bId, shape(r8.data.apiEndpoints));
    check('B5 defaultEndpointId 跟随', r8.data.defaultEndpointId === bId);
    const rowB5 = await stored();
    check('B5 旧列 base_url / api_key 同步为默认接入点（回滚兼容投影）', rowB5.base_url === 'https://e2e-b2.example/v1' && rowB5.api_key === '');

    // B6 默认接入点换回原来的
    const r9 = await put({ apiEndpoints: [{ id: defaultEpId, isDefault: true }] });
    const defaultAfterB6 = r9.data.apiEndpoints.filter((ep: Ep) => ep.isDefault);
    check('B6 设回原默认 → 恰好一个默认且是它', r9.status === 200 && defaultAfterB6.length === 1 && defaultAfterB6[0].id === defaultEpId, shape(r9.data.apiEndpoints));
    const rowB6 = await stored();
    check('B6 旧列 base_url / api_key 跟随恢复', rowB6.base_url === eps0.find((ep) => ep.id === defaultEpId)?.baseUrl && rowB6.api_key.length === (snap.apiKey as string).length);
    // ── C. 手动模型：添加 → 改展示名 → 移动归属 → 移除 ──
    console.log('C. 手动模型');
    // C1 添加（页面 addManualModel → saveEndpointModels：{ apiEndpoints: [{ id, models: 整包 }] }）
    const r10 = await put({ apiEndpoints: [{ id: aId, models: [{ id: 'e2e-model-a1', name: 'A1 展示名' }] }] });
    const a1Ep = r10.data.apiEndpoints.find((ep: Ep) => ep.id === aId);
    check('C1 手动添加模型 → 200、清单生效', r10.status === 200 && a1Ep?.models.length === 1 && a1Ep.models[0].id === 'e2e-model-a1' && a1Ep.models[0].name === 'A1 展示名', shape(r10.data.apiEndpoints));
    check('C1 其它接入点的清单不变', r10.data.apiEndpoints.find((ep: Ep) => ep.id === legacyEpId)?.models.length === legacyModels.length);
    const legacyRowC = await stored();
    const legacyCmC = (legacyRowC.custom_models as Array<{ id: string }>).find((m: { id: string }) => m.id === 'e2e-model-a1');
    check('C1 非默认接入点的手动模型投影到旧列 custom_models（带 baseUrl）', Boolean(legacyCmC), legacyRowC.custom_models);

    // C2 改展示名（页面 saveModelName：清单里同 id 换 name）
    const r11 = await put({ apiEndpoints: [{ id: aId, models: [{ id: 'e2e-model-a1', name: 'A1 改名' }] }] });
    check('C2 修改展示名 → 200、生效', r11.status === 200 && r11.data.apiEndpoints.find((ep: Ep) => ep.id === aId)?.models[0]?.name === 'A1 改名');

    // C3 清除展示名（草稿为空 → { id }）
    const r12 = await put({ apiEndpoints: [{ id: aId, models: [{ id: 'e2e-model-a1' }] }] });
    const a1Cleared = r12.data.apiEndpoints.find((ep: Ep) => ep.id === aId)?.models[0];
    check('C3 清除展示名 → 生效', r12.status === 200 && a1Cleared?.id === 'e2e-model-a1' && a1Cleared.name === undefined);

    // C4 再加一个模型（追加，不覆盖已有）
    const a1Now = r12.data.apiEndpoints.find((ep: Ep) => ep.id === aId)!.models;
    const r13 = await put({ apiEndpoints: [{ id: aId, models: [...a1Now, { id: 'e2e-model-a2' }] }] });
    const aModels = r13.data.apiEndpoints.find((ep: Ep) => ep.id === aId)?.models.map((m: { id: string }) => m.id).join(',');
    check('C4 追加第二个模型 → 两个都在', r13.status === 200 && aModels === 'e2e-model-a1,e2e-model-a2', aModels);

    // 页面：添加 / 改名后会刷新模型列表
    const m1 = await getModels('?includeHidden=1&refresh=1');
    const a1Row = m1.data.models.find((m: Json) => m.id === 'e2e-model-a1');
    check('C4 GET /api/models：手动模型归属 / 来源正确', m1.status === 200 && a1Row?.endpointId === aId && a1Row?.source === 'manual', a1Row);
    const a2Row = m1.data.models.find((m: Json) => m.id === 'e2e-model-a2');
    check('C4 GET /api/models：两个手动模型都出现', a2Row?.endpointId === aId && a2Row?.source === 'manual', a2Row);

    // C5 移动归属（页面 moveModel：一次 PUT 两个 patch —— 目标清单追加、原清单剔除）
    const targetB = r13.data.apiEndpoints.find((ep: Ep) => ep.id === bId)!;
    const sourceA = r13.data.apiEndpoints.find((ep: Ep) => ep.id === aId)!;
    const movingEntry = sourceA.models.find((m: { id: string }) => m.id === 'e2e-model-a1')!;
    const r14 = await put({
      apiEndpoints: [
        { id: bId, models: [...targetB.models, movingEntry] },
        { id: aId, models: sourceA.models.filter((m: { id: string }) => m.id !== 'e2e-model-a1') },
      ],
    });
    const movedFrom = r14.data.apiEndpoints.find((ep: Ep) => ep.id === aId)?.models.map((m: { id: string }) => m.id).join(',');
    const movedTo = r14.data.apiEndpoints.find((ep: Ep) => ep.id === bId)?.models.map((m: { id: string }) => m.id).join(',');
    check('C5 移动归属 → 原接入点剔除', r14.status === 200 && movedFrom === 'e2e-model-a2', `${r14.status} from=${movedFrom}`);
    check('C5 移动归属 → 目标接入点追加', movedTo === 'e2e-model-a1', `to=${movedTo}`);
    const m2 = await getModels('?includeHidden=1&refresh=1');
    const movedRow = m2.data.models.find((m: Json) => m.id === 'e2e-model-a1');
    check('C5 移动后 GET /api/models 的归属跟随', movedRow?.endpointId === bId, movedRow);

    // C6 移除手动模型（页面 removeManualModel）
    const targetB2 = r14.data.apiEndpoints.find((ep: Ep) => ep.id === bId)!;
    const r15 = await put({ apiEndpoints: [{ id: bId, models: targetB2.models.filter((m: { id: string }) => m.id !== 'e2e-model-a1') }] });
    const removedTo = r15.data.apiEndpoints.find((ep: Ep) => ep.id === bId)?.models.map((m: { id: string }) => m.id).join(',');
    check('C6 移除手动模型 → 生效', r15.status === 200 && removedTo === '', `remaining=${removedTo}`);
    const rowC6 = await stored();
    check('C6 旧列 custom_models 不再包含它', !((rowC6.custom_models as Array<{ id: string }>).some((m) => m.id === 'e2e-model-a1')), rowC6.custom_models);
    // ── D. 分类 / 隐藏 / 全部启用 ──
    console.log('D. 分类与隐藏');
    const cats0 = (g0.data.modelCategories || {}) as Record<string, string>;
    const hidden0 = (g0.data.disabledModels || []) as string[];
    // D1 设分类（页面 setModelCategory：{ modelCategories: { [id]: cat } }）
    const r16 = await put({ modelCategories: { 'e2e-model-a2': 'eval' } });
    check('D1 设置分类 → 200、生效', r16.status === 200 && r16.data.modelCategories['e2e-model-a2'] === 'eval');
    check('D1 其它分类保持', Object.entries(cats0).every(([id, cat]) => r16.data.modelCategories[id] === cat), r16.data.modelCategories);
    const m3 = await getModels('?includeHidden=1');
    check('D1 GET /api/models 带出分类', m3.data.models.find((m: Json) => m.id === 'e2e-model-a2')?.category === 'eval');

    // D2 改分类
    const r17 = await put({ modelCategories: { 'e2e-model-a2': 'generator' } });
    check('D2 修改分类 → 生效', r17.status === 200 && r17.data.modelCategories['e2e-model-a2'] === 'generator');

    // D3 取消分类（选「生成+测试」→ modelCategoriesUnset）
    const r18 = await put({ modelCategoriesUnset: ['e2e-model-a2'] });
    check('D3 取消分类（both）→ 从 map 移除', r18.status === 200 && !('e2e-model-a2' in r18.data.modelCategories));
    check('D3 取消分类不动其它分类', Object.keys(cats0).every((id) => r18.data.modelCategories[id] === cats0[id]));

    // D4 隐藏（页面 toggleDisabled：全量 disabledModels）
    const r19 = await put({ disabledModels: [...hidden0, 'e2e-model-a2'] });
    check('D4 隐藏模型 → 200、生效', r19.status === 200 && r19.data.disabledModels.includes('e2e-model-a2'));
    check('D4 原有隐藏项保持', hidden0.every((id) => r19.data.disabledModels.includes(id)), r19.data.disabledModels);
    const m4 = await getModels('?includeHidden=1');
    check('D4 GET /api/models?includeHidden=1 标记 disabled', m4.data.models.find((m: Json) => m.id === 'e2e-model-a2')?.disabled === true);
    const m4b = await getModels('?refresh=1');
    check('D4 不带 includeHidden 时不返回被隐藏的模型', m4b.status === 200 && !m4b.data.models.some((m: Json) => m.id === 'e2e-model-a2'), m4b.data.error);

    // D5 启用（再点一次）
    const r20 = await put({ disabledModels: r19.data.disabledModels.filter((id: string) => id !== 'e2e-model-a2') });
    check('D5 取消隐藏 → 生效', r20.status === 200 && !r20.data.disabledModels.includes('e2e-model-a2'));

    // D6 隐藏 → 全部启用（页面 enableAllModels：disabledModels: []）
    await put({ disabledModels: [...hidden0, 'e2e-model-a2'] });
    const r21 = await put({ disabledModels: [] });
    check('D6 全部启用 → 隐藏列表清空', r21.status === 200 && r21.data.disabledModels.length === 0);
    check('D6 全部启用不影响分类与接入点', Object.keys(cats0).every((id) => r21.data.modelCategories[id] === cats0[id]) && r21.data.apiEndpoints.length === eps0.length + 2);

    // D7 只改 disabledModels 时接入点与清单不变
    const r22 = await put({ disabledModels: ['e2e-model-a2'] });
    check('D7 只改隐藏列表不动接入点清单', r22.status === 200 && r22.data.apiEndpoints.find((ep: Ep) => ep.id === aId)?.models.map((m: { id: string }) => m.id).join(',') === 'e2e-model-a2');
    await put({ disabledModels: hidden0 });
    // ── E. 校验分支（全部应 400，且不写库） ──
    console.log('E. 参数校验');
    const beforeE = shape((await stored()).api_endpoints) + JSON.stringify((await stored()).model_categories) + JSON.stringify((await stored()).disabled_models);
    const bad1 = await put({ apiEndpoints: [{ id: aId, rateLimitTier: 'unlimited' }] });
    check('E1 非法限流档位 → 400', bad1.status === 400, bad1);
    const bad2 = await put({ apiEndpoints: [{ id: aId, models: [{ model: 'wrong-key' }] }] });
    check('E2 清单条目键名写错 → 400（不会被当成空清单）', bad2.status === 400, bad2);
    const bad3 = await put({ apiEndpoints: [{ name: '缺地址' }] });
    check('E3 新增接入点缺地址 → 400', bad3.status === 400, bad3);
    const bad4 = await put({ apiEndpoints: [{ id: aId, baseUrl: '' }] });
    check('E4 地址传空串 → 400', bad4.status === 400, bad4);
    const bad5 = await put({ apiEndpointsReplace: true, apiEndpoints: [] });
    check('E5 整包替换传空列表 → 400', bad5.status === 400, bad5);
    const bad6 = await put({ apiEndpoints: [{ id: aId, models: [{ id: '' }] }] });
    check('E6 清单条目 id 为空 → 400', bad6.status === 400, bad6);
    const bad7 = await put({ apiEndpoints: [{ id: aId, isDefault: 'yes' }] });
    check('E7 isDefault 非布尔 → 400', bad7.status === 400, bad7);
    const bad8 = await put({ modelCategories: { 'e2e-model-a2': 'nope' } });
    check('E8 非法分类 → 400', bad8.status === 400, bad8);
    const bad9 = await put({ apiEndpoints: [{ id: aId, apiKey: 12345 }] });
    check('E9 apiKey 非字符串 → 400', bad9.status === 400, bad9);
    const afterE = shape((await stored()).api_endpoints) + JSON.stringify((await stored()).model_categories) + JSON.stringify((await stored()).disabled_models);
    check('E 全部被拒请求都没有写库', beforeE === afterE);
    // 校验通过但清单仍应完好（确认上面的错误请求没有顺带清空 aId 的清单）
    const gAfterE = await getSettings();
    check('E 校验失败后 aId 的手动清单仍完好', gAfterE.data.apiEndpoints.find((ep: Ep) => ep.id === aId)?.models.map((m: { id: string }) => m.id).join(',') === 'e2e-model-a2');

    // ── F. 测试连接（真实外呼） ──
    console.log('F. 测试连接');
    // F1 不存在的域名 → 应返回 ok=false 与可读错误，而不是抛 500
    const t1 = await testConnection({ endpointId: bId, baseUrl: 'https://e2e-not-exist.invalid/v1', apiKey: 'sk-x' });
    check('F1 不可达地址 → ok=false 且带错误信息', t1.status === 200 && t1.data.ok === false && typeof t1.data.error === 'string' && t1.data.error.length > 0, t1.data);
    // F2 已保存的真实接入点（dev 默认网关）→ 列出模型数
    const t2 = await testConnection({ endpointId: defaultEpId });
    check('F2 真实接入点测试 → ok=true 且带模型数', t2.data.ok === true && typeof t2.data.count === 'number', t2.data);
    // F3 缺 Key 的接入点 → 400 + 提示
    const t3 = await testConnection({ endpointId: bId });
    check('F3 未配置 Key 的接入点 → 400 并提示填 Key', t3.status === 400 && t3.data.ok === false, t3.data);

    // ── G. 删除接入点 ──
    console.log('G. 删除接入点');
    // G1 删除带手动模型的接入点（页面 removeEndpoint：{ apiEndpointsRemove: [id] }）
    const r23 = await put({ apiEndpointsRemove: [aId] });
    const afterG1 = r23.data.apiEndpoints;
    check('G1 删除接入点 → 200、已移除', r23.status === 200 && !afterG1.some((ep: Ep) => ep.id === aId), shape(afterG1));
    check('G1 它的手动模型随之消失（不在任何清单里）', !afterG1.some((ep: Ep) => ep.models.some((m) => m.id === 'e2e-model-a2')));
    check('G1 其它接入点保持', afterG1.some((ep: Ep) => ep.id === legacyEpId && ep.models.length === legacyModels.length) && afterG1.some((ep: Ep) => ep.id === bId));
    // G2 删除当前默认接入点 → 剩余第一个成为默认，恰好一个
    const r24 = await put({ apiEndpointsRemove: [bId] });
    const afterG2 = r24.data.apiEndpoints;
    check('G2 删除非默认接入点 → 默认不变', r24.status === 200 && afterG2.filter((ep: Ep) => ep.isDefault).length === 1 && afterG2.find((ep: Ep) => ep.isDefault)?.id === defaultEpId, shape(afterG2));
    check('G2 删除后接入点数回到基线', afterG2.length === eps0.length);
    const finalShape = shape(afterG2.map((ep: Ep) => ({ ...ep, hasKey: ep.hasKey })));
    console.log('      收尾形态:', finalShape);
    // __STEPS_H__
    console.log(failed === 0 ? 'PASS（全部通过）' : `FAIL（${failed} 项未通过）`);
  } finally {
    globalThis.fetch = realFetch;
    await restoreModelSettingsSnapshot(snap);
    const after = await stored();
    console.log('已还原真实配置, api_endpoints（脱敏）:', shape(after.api_endpoints), '| custom_models 条数:', Array.isArray(after.custom_models) ? after.custom_models.length : 'n/a');
  }
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('ERR', e instanceof Error ? e.message : e);
  process.exit(1);
});
