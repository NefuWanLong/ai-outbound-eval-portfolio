// 纯函数自测：接入点解析 / 旧列投影 / 合并语义 / 路由归属。不连数据库、不改真实配置。
// 跑法：pnpm exec tsx scripts/test-model-endpoints.ts
import {
  applyEndpointParams,
  endpointNameFromUrl,
  mergeEndpoint,
  nextEndpointId,
  normalizeBaseUrl,
  normalizeDefaultEndpoint,
  parseStoredEndpoints,
  projectEndpointsToLegacyColumns,
  projectLegacyConfigToEndpoints,
  type ModelApiEndpoint,
} from '../lib/model-endpoints';
import { endpointPathPrefix, pickEndpointForModel } from '../lib/model-gateway';

let failed = 0;
function check(label: string, ok: boolean, detail?: unknown) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${label}`);
  if (!ok) {
    failed += 1;
    if (detail !== undefined) console.log('      ', JSON.stringify(detail));
  }
}
const NLP = 'http://nlp.zhenguanyu.com/api/nlp-llm-pro-vision-server/v1';
process.env.MODEL_API_KEY = '';
process.env.MODEL_BASE_URL = '';

console.log('1. normalizeBaseUrl');
check('完整端点剥后缀', normalizeBaseUrl(`${NLP}/chat/completions`) === NLP);
check('带 /v1 原样', normalizeBaseUrl(NLP) === NLP);
check('无版本段补 /v1', normalizeBaseUrl('https://a.example') === 'https://a.example/v1');
check('空 → 默认网关', normalizeBaseUrl('') === 'https://model.zhenguanyu.com/v1');
check('尾部斜杠去掉', normalizeBaseUrl('https://a.example/v1/') === 'https://a.example/v1');

console.log('2. 旧列投影（与 dev 库真实形态一致）');
const legacy = projectLegacyConfigToEndpoints({
  baseUrl: 'https://model.zhenguanyu.com/v1',
  apiKey: 'sk-global',
  customModels: [
    { id: 'ai-call', baseUrl: `${NLP}/chat/completions`, apiKey: 'k-nlp' },
    { id: 'alias-model', name: '别名' },
    { id: 'nlp-sibling', baseUrl: NLP, apiKey: 'k-nlp' },
    { id: 'only-key', apiKey: 'sk-global' },
    { id: 'same-url', baseUrl: 'https://model.zhenguanyu.com/v1' },
    { id: '', apiKey: 'k-x' },
    'garbage' as unknown as { id: string },
  ],
});
check('默认接入点 + 1 个独立接入点', legacy.length === 2, legacy.map((e) => e.id));
check('默认接入点 id = default', legacy[0].id === 'default' && legacy[0].isDefault === true);
check('默认接入点 tier = global', legacy[0].rateLimitTier === 'global');
check('默认接入点名称由地址派生', legacy[0].name === 'model.zhenguanyu.com');
check('继承全局配置的自定义模型 → 默认接入点手动清单', legacy[0].models.some((m) => m.id === 'alias-model' && m.name === '别名'));
check('只带 Key 且等于全局 Key 的模型 → 默认接入点（不另建接入点）', legacy[0].models.some((m) => m.id === 'only-key'));
check('只带地址且等于全局地址、继承 Key 的模型 → 默认接入点', legacy[0].models.some((m) => m.id === 'same-url'));
check('空 id / 非对象条目丢弃', !legacy.some((e) => e.models.some((m) => m.id === '')));
const nlp = legacy[1];
check('同地址同 Key 的模型归入同一独立接入点', nlp.models.map((m) => m.id).join(',') === 'ai-call,nlp-sibling', nlp.models);
check('独立接入点地址已归一化（端点后缀剥掉）', nlp.baseUrl === NLP, nlp.baseUrl);
check('独立接入点 tier = dedicated', nlp.rateLimitTier === 'dedicated');
check('独立接入点名称由地址派生', nlp.name === 'nlp.zhenguanyu.com/api/nlp-llm-pro-vision-server', nlp.name);
check('接入点 id 不含 Key 明文', !legacy.some((e) => e.id.includes('k-nlp')));

console.log('3. 路由归属（重构前行为必须保持）');
const r1 = pickEndpointForModel(legacy, 'ai-call');
check('ai-call → nlp 接入点', r1.endpoint === nlp && r1.match === 'manual');
const r2 = pickEndpointForModel(legacy, 'model-glm-5.3');
check('未知模型 → 默认接入点兜底', r2.endpoint === legacy[0] && r2.match === 'default');
const r3 = pickEndpointForModel(legacy, 'alias-model');
check('默认接入点手动模型 → 默认接入点', r3.endpoint === legacy[0] && r3.match === 'manual');
const prefixEp: ModelApiEndpoint = {
  id: 'ep-p', name: 'p', baseUrl: 'https://h.example/api/svc/v1', apiKey: 'k', models: [], rateLimitTier: 'dedicated',
};
check('endpointPathPrefix 去掉版本段', endpointPathPrefix('https://h.example/api/svc/v1') === 'api/svc/');
check('endpointPathPrefix 根路径 → 空', endpointPathPrefix('https://h.example/v1') === '');
const r4 = pickEndpointForModel([...legacy, prefixEp], 'api/svc/some-model');
check('模型 ID 带接入点路径前缀 → 前缀匹配', r4.endpoint === prefixEp && r4.match === 'prefix');
const r5 = pickEndpointForModel([...legacy, prefixEp], 'model-glm-5.3');
check('前缀不命中仍回退默认', r5.endpoint === legacy[0]);

console.log('4. 新结构解析（parseStoredEndpoints）');
const stored = parseStoredEndpoints([
  { baseUrl: 'https://a.example/v1', apiKey: 'ka', models: [{ id: 'm1' }, { id: 'm1' }, { id: '' }, { id: 'm2', name: 'M2' }] },
  { id: 'b', name: 'B', baseUrl: 'https://b.example/v1', apiKey: 'kb', models: 'not-array', isDefault: true, rateLimitTier: 'global' },
  { baseUrl: '' },
  'garbage',
]);
check('无地址 / 非对象条目丢弃', stored.length === 2);
check('缺 id 时补齐', stored[0].id === 'ep-1');
check('手动清单去重、去空 id', stored[0].models.map((m) => m.id).join(',') === 'm1,m2');
check('models 非数组 → []', Array.isArray(stored[1].models) && stored[1].models.length === 0);
check('isDefault / tier 保留', stored[1].isDefault === true && stored[1].rateLimitTier === 'global');
check('没有 isDefault → 第一个成为默认', normalizeDefaultEndpoint([{ ...prefixEp }, { ...prefixEp, id: 'y' }])[0].isDefault === true);
check('非默认接入点缺省 tier = dedicated', parseStoredEndpoints([{ baseUrl: 'https://c.example/v1' }])[0].rateLimitTier === 'dedicated');

console.log('5. mergeEndpoint 字段级合并');
const base = parseStoredEndpoints([
  { id: 'default', name: '内部网关', baseUrl: 'https://model.zhenguanyu.com/v1', apiKey: 'sk-global', isDefault: true, rateLimitTier: 'global', models: [{ id: 'a' }] },
  { id: 'ep-2', name: '生成网关', baseUrl: NLP, apiKey: 'k-nlp', models: [{ id: 'ai-call' }] },
]);
const m1 = mergeEndpoint(base, { id: 'ep-2', name: '生成网关2' });
check('改名不动其它字段', m1[1].name === '生成网关2' && m1[1].apiKey === 'k-nlp' && m1[1].models.length === 1 && m1[1].baseUrl === NLP);
check('不修改入参', base[1].name === '生成网关');
check('apiKey 不传 / null = 不动', mergeEndpoint(base, { id: 'ep-2' })[1].apiKey === 'k-nlp' && mergeEndpoint(base, { id: 'ep-2', apiKey: null })[1].apiKey === 'k-nlp');
check('apiKey 空串 = 清除', mergeEndpoint(base, { id: 'ep-2', apiKey: '' })[1].apiKey === '');
check('models 不传 = 不动', mergeEndpoint(base, { id: 'ep-2' })[1].models.length === 1);
check('models 空数组 = 清空清单', mergeEndpoint(base, { id: 'ep-2', models: [] })[1].models.length === 0);
const m4 = mergeEndpoint(base, { id: 'ep-2', models: [{ id: 'x' }, { id: 'ai-call', name: 'AI' }] });
check('models 传了 = 整包替换该接入点清单', m4[1].models.length === 2 && m4[1].models[1].name === 'AI');
const m5 = mergeEndpoint(base, { id: 'ep-2', isDefault: true });
check('mergeEndpoint 本身不去重 isDefault（由 applyEndpointParams 末尾保证）', m5.filter((e) => e.isDefault).length === 2);
check('applyEndpointParams 设为默认 → 原默认取消、恰好一个', (() => {
  const out = applyEndpointParams(base, { apiEndpoints: [{ id: 'ep-2', isDefault: true }] });
  return out.filter((e) => e.isDefault).length === 1 && out[1].isDefault === true && out[0].isDefault === undefined;
})());
const m6 = mergeEndpoint(base, { name: '新接入点', baseUrl: 'https://c.example', apiKey: 'kc' });
check('不带 id → 新增到末尾，id 自动生成', m6.length === 3 && m6[2].id === nextEndpointId(base) && m6[2].baseUrl === 'https://c.example/v1');
check('新增接入点名称缺省由地址派生', mergeEndpoint(base, { baseUrl: 'https://c.example' })[2].name === 'c.example');
check('新增接入点名称传空串 → 地址派生名', mergeEndpoint(base, { baseUrl: 'https://c.example', name: '' })[2].name === 'c.example');
check('新增接入点缺省 tier = dedicated', mergeEndpoint(base, { baseUrl: 'https://c.example' })[2].rateLimitTier === 'dedicated');
const m7 = mergeEndpoint(base, { id: 'ep-2', baseUrl: 'https://d.example/v1' });
check('显式命名过的接入点改地址不跟随', m7[1].name === '生成网关', m7[1].name);
check('未显式改名且旧名是地址派生 → 名称跟随', mergeEndpoint(parseStoredEndpoints([{ id: 'ep-2', baseUrl: 'https://old.example/v1', apiKey: 'k' }]), { id: 'ep-2', baseUrl: 'https://d.example/v1' })[0].name === 'd.example');
check('显式改名 + 改地址 → 用显式名', mergeEndpoint(base, { id: 'ep-2', baseUrl: 'https://d.example/v1', name: '自定义' })[1].name === '自定义');
check('名称传空串 → 回退地址派生名', mergeEndpoint(base, { id: 'ep-2', name: '' })[1].name === 'nlp.zhenguanyu.com/api/nlp-llm-pro-vision-server');
check('rateLimitTier 非法值忽略', mergeEndpoint(base, { id: 'ep-2', rateLimitTier: 'fast' })[1].rateLimitTier === 'dedicated');

console.log('6. applyEndpointParams 合并语义');
const p1 = applyEndpointParams(base, { apiEndpoints: [{ id: 'ep-2', name: '改名' }] });
check('只传一个接入点 → 另一个不动', p1.length === 2 && p1[0].apiKey === 'sk-global' && p1[1].name === '改名');
const p2 = applyEndpointParams(base, { apiEndpointsRemove: ['default'] });
check('删除默认接入点 → 剩余第一个成为默认', p2.length === 1 && p2[0].id === 'ep-2' && p2[0].isDefault === true);
const p3 = applyEndpointParams(base, { apiEndpointsReplace: true, apiEndpoints: [{ name: 'X', baseUrl: 'https://x.example/v1', apiKey: 'kx' }] });
check('整包替换', p3.length === 1 && p3[0].name === 'X' && p3[0].isDefault === true);
const p3b = applyEndpointParams(base, { apiEndpointsReplace: true, apiEndpoints: [] });
check('整包替换传空列表 → 视为误传，不清空', p3b.length === 2 && p3b[0].apiKey === 'sk-global');
const p4 = applyEndpointParams(base, {});
check('不传任何字段 → 不变', JSON.stringify(p4) === JSON.stringify(base));
check('apiKey null（旧参数）→ 不清除', applyEndpointParams(base, { apiKey: null })[0].apiKey === 'sk-global');
check('apiKey 空串（旧参数）→ 清除默认接入点 Key', applyEndpointParams(base, { apiKey: '' })[0].apiKey === '');

console.log('7. 旧参数兼容映射（与旧写入层语义一致）');
const c1 = applyEndpointParams(base, { baseUrl: 'https://new-default.example/v1', apiKey: 'sk-new' });
check('baseUrl/apiKey → 默认接入点', c1[0].baseUrl === 'https://new-default.example/v1' && c1[0].apiKey === 'sk-new' && c1[1].apiKey === 'k-nlp');
const c2 = applyEndpointParams(base, { customModels: [{ id: 'new-model', name: 'N' }] });
check('不带独立配置的 customModel → 默认接入点清单', c2[0].models.some((m) => m.id === 'new-model' && m.name === 'N'));
const c3 = applyEndpointParams(base, { customModels: [{ id: 'ai-call', name: 'AI 呼叫' }] });
check('已有独立模型只改名 → 留在原接入点（不复制到默认）', c3[1].models[0].name === 'AI 呼叫' && c3[0].models.length === 1 && !c3[0].models.some((m) => m.id === 'ai-call'));
const c3b = applyEndpointParams(base, { customModels: [{ id: 'ai-call' }] });
check('只传 id → 一切不变', JSON.stringify(c3b) === JSON.stringify(base));
const c4 = applyEndpointParams(base, { customModels: [{ id: 'sibling', baseUrl: `${NLP}/chat/completions`, apiKey: 'k-nlp' }] });
check('与现有接入点同址同 Key → 归入它', c4.length === 2 && c4[1].models.some((m) => m.id === 'sibling'));
const c5 = applyEndpointParams(base, { customModels: [{ id: 'brand-new', baseUrl: 'https://z.example/v1', apiKey: 'kz' }] });
check('新的独立配置 → 新建接入点（插在默认之后）', c5.length === 3 && c5[1].baseUrl === 'https://z.example/v1' && c5[1].models[0].id === 'brand-new' && c5[1].rateLimitTier === 'dedicated');
const c6 = applyEndpointParams(base, { customModels: [{ id: 'key-inherit', baseUrl: 'https://y.example/v1' }] });
check('只带地址 → Key 回退默认接入点的 Key', c6[1].apiKey === 'sk-global', c6[1]);
const c6b = applyEndpointParams(base, { customModels: [{ id: 'same-as-default', baseUrl: 'https://model.zhenguanyu.com/v1/chat/completions' }] });
check('地址归一化后等于默认地址且继承 Key → 默认接入点', c6b.length === 2 && c6b[0].models.some((m) => m.id === 'same-as-default'));
// 旧写入层语义：空串 = 清除该字段，回退全局配置。模型仍在 nlp 地址上 → 归入「nlp 地址 + 全局 Key」的接入点（新建的插在默认之后），而不是留在原接入点
const c7 = applyEndpointParams(base, { customModels: [{ id: 'ai-call', apiKey: '' }] });
check('空串 Key：模型迁到「原地址 + 全局 Key」的接入点，原接入点清单里不再有它', c7.length === 3 && !c7[2].models.some((m) => m.id === 'ai-call') && c7[1].baseUrl === NLP && c7[1].apiKey === 'sk-global' && c7[1].models[0].id === 'ai-call', c7);
check('模型迁走后原接入点保留（Key 不丢；清单为空 = 纯自动发现）', c7[2].apiKey === 'k-nlp' && c7[2].models.length === 0 && c7[2].name === '生成网关');
// 再清掉地址 → 有效配置 = 默认接入点 → 回到默认接入点
const c7c = applyEndpointParams(c7, { customModels: [{ id: 'ai-call', baseUrl: '' }] });
check('再清除地址 → 有效配置 = 默认接入点 → 回到默认接入点清单', c7c.length === 2 && c7c[0].models.some((m) => m.id === 'ai-call') && !c7c.slice(1).some((e) => e.models.some((m) => m.id === 'ai-call')), c7c);
check('模型迁走后，上一步自动建的「nlp + 全局 Key」接入点被清理；显式建的生成网关（Key 保留）不受影响', c7c.length === 2 && c7c[1].apiKey === 'k-nlp' && c7c[1].name === '生成网关', c7c);
const c7d = applyEndpointParams(base, { customModels: [{ id: 'ai-call', baseUrl: 'https://moved.example/v1' }] });
check('只改独立地址 → Key 保持、迁到新接入点、原接入点移除', c7d.length === 3 && !c7d[2].models.some((m) => m.id === 'ai-call') && c7d[1].baseUrl === 'https://moved.example/v1' && c7d[1].apiKey === 'k-nlp' && c7d[1].models[0].id === 'ai-call', c7d);
const c7e = applyEndpointParams(base, { customModels: [{ id: 'a', baseUrl: 'https://model.zhenguanyu.com/v1', apiKey: 'sk-global' }] });
check('默认接入点清单里的模型显式传「= 默认接入点配置」→ 仍在默认接入点', c7e.length === 2 && c7e[0].models.some((m) => m.id === 'a'));
const c8 = applyEndpointParams(base, { customModelsRemove: ['ai-call'] });
check('customModelsRemove → 从接入点清单删除', c8[1].models.length === 0);
const c9 = applyEndpointParams(base, { customModelsReplace: true, customModels: [{ id: 'only' }] });
check('customModelsReplace → 清空所有清单后合入', c9[0].models.length === 1 && c9[0].models[0].id === 'only' && c9[1].models.length === 0);
check('customModelsReplace 后接入点本身保留（Key 不丢）', c9[1].apiKey === 'k-nlp');
const c10 = applyEndpointParams(base, { customModels: [{ id: 'new-on-default' }, { id: 'ai-call', name: '改名' }] });
check('多条合入互不影响', c10[0].models.some((m) => m.id === 'new-on-default') && c10[1].models[0].name === '改名' && c10[1].models[0].id === 'ai-call');

console.log('8. 接入点 → 旧列投影（回滚兼容）');
const back = projectEndpointsToLegacyColumns(base);
check('默认接入点 → base_url/api_key', back.baseUrl === 'https://model.zhenguanyu.com/v1' && back.apiKey === 'sk-global');
check('默认接入点的手动模型 → custom_models（不带 baseUrl/apiKey）', back.customModels.some((m) => m.id === 'a' && m.baseUrl === undefined && m.apiKey === undefined), back.customModels);
check('非默认接入点手动模型 → custom_models（带 baseUrl/apiKey）', back.customModels.some((m) => m.id === 'ai-call' && m.baseUrl === NLP && m.apiKey === 'k-nlp'));
check('默认接入点的模型排在前面', back.customModels[0].id === 'a');
const roundTrip = projectLegacyConfigToEndpoints({ baseUrl: back.baseUrl, apiKey: back.apiKey, customModels: back.customModels });
check('投影往返一致（旧列 → 接入点 → 旧列）', JSON.stringify(projectEndpointsToLegacyColumns(roundTrip)) === JSON.stringify(back), projectEndpointsToLegacyColumns(roundTrip));
check('往返后默认接入点清单一致', JSON.stringify(roundTrip[0].models) === JSON.stringify(base[0].models));
// 真实 dev 数据形态：旧列 → 接入点 → 旧列，ai-call 的完整端点地址会被归一化，其余不变
const devShape = projectLegacyConfigToEndpoints({ baseUrl: 'https://model.zhenguanyu.com/v1', apiKey: 'sk-global', customModels: [{ id: 'ai-call', baseUrl: `${NLP}/chat/completions`, apiKey: 'k-nlp' }] });
const devBack = projectEndpointsToLegacyColumns(devShape);
check('dev 形态往返：custom_models 仍含 ai-call + 独立配置', devBack.customModels.length === 1 && devBack.customModels[0].id === 'ai-call' && devBack.customModels[0].apiKey === 'k-nlp' && devBack.customModels[0].baseUrl === NLP);
check('默认接入点被删除后重新投影 → 第一个成为默认', projectEndpointsToLegacyColumns(parseStoredEndpoints([{ id: 'x', baseUrl: 'https://x.example/v1', apiKey: 'k' }])).baseUrl === 'https://x.example/v1');
console.log('endpointNameFromUrl:', endpointNameFromUrl('https://h.example/api/svc/v1'));

console.log(failed === 0 ? 'PASS（全部通过）' : `FAIL（${failed} 项未通过）`);
process.exit(failed === 0 ? 0 : 1);
