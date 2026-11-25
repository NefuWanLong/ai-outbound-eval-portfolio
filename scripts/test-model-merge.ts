// 自测模型配置写入层的合并语义（防止「新加模型覆盖掉旧模型」回归）。
// 覆盖两层：新参数 apiEndpoints（接入点 CRUD + 清单整包替换）与旧参数 customModels（字段级合并、空串清除、删除、整包替换）。
// ⚠️ 会临时改写 model_settings，开始前先快照真实配置，结束（含失败）后严格还原快照，绝不硬编码清空。
// 跑法：pnpm exec tsx scripts/test-model-merge.ts
import { queryOne } from '../lib/db';
import { upsertModelSettings } from '../lib/model-settings-store';
import { getModelApiSettings, resetModelGatewayCache } from '../lib/model-gateway';
import { loadModelSettingsSnapshot, restoreModelSettingsSnapshot } from './_model-settings-snapshot';

let failed = 0;
function check(label: string, ok: boolean, detail?: unknown) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${label}`);
  if (!ok) {
    failed += 1;
    if (detail !== undefined) console.log('      ', JSON.stringify(detail));
  }
}

async function effective() {
  return getModelApiSettings(true);
}

type StoredRow = { base_url: string; api_key: string; custom_models: unknown; api_endpoints: unknown };
async function stored(): Promise<StoredRow> {
  const row = await queryOne<StoredRow>(
    `select base_url, api_key, custom_models, api_endpoints from jotl97ayswo1_model_settings where key = 'default'`
  );
  return row as StoredRow;
}

/** 调试输出用：接入点列表只保留结构信息，绝不打印 Key 明文 */
function shape(eps: unknown): string {
  return JSON.stringify(
    (Array.isArray(eps) ? eps : []).map((ep) => ({
      id: ep.id,
      baseUrl: ep.baseUrl,
      keyLen: typeof ep.apiKey === 'string' ? ep.apiKey.length : 0,
      models: Array.isArray(ep.models) ? ep.models.map((m: { id: string }) => m.id) : [],
      isDefault: ep.isDefault === true,
      autoCreated: ep.autoCreated === true,
    }))
  );
}

async function main() {
  const snap = await loadModelSettingsSnapshot();
  console.log('快照（真实配置）api_endpoints（脱敏）:', shape(snap.apiEndpoints), '| custom_models 条数:', Array.isArray(snap.customModels) ? snap.customModels.length : 'n/a');
  try {
    resetModelGatewayCache();

    // 基线：整包替换成已知接入点列表（真实配置已快照，结束会还原）
    await upsertModelSettings({
      apiEndpointsReplace: true,
      apiEndpoints: [
        { id: 'default', name: '默认', baseUrl: 'https://model.zhenguanyu.com/v1', apiKey: 'sk-global', isDefault: true, rateLimitTier: 'global' },
        { id: 'ep-a', name: 'A 网关', baseUrl: 'https://a.example/v1', apiKey: 'sk-a', rateLimitTier: 'dedicated' },
      ],
      modelCategories: { 'merge-a': 'generator', 'merge-b': 'eval' },
    });
    let s = await effective();
    check('基线：两个接入点', s.endpoints.length === 2 && s.endpoints[1].id === 'ep-a');
    check('基线：api_endpoints 已落库为唯一真源', Array.isArray((await stored()).api_endpoints) && ((await stored()).api_endpoints as unknown[]).length === 2);
    check('基线：旧列同步投影（base_url / api_key / custom_models=空）', s.baseUrl === 'https://model.zhenguanyu.com/v1' && s.apiKey === 'sk-global' && s.customModels.length === 0);

    // ===== A. 旧参数 customModels（兼容路径，与重构前语义一致）=====
    console.log('A. 旧参数 customModels 兼容');
    await upsertModelSettings({
      customModels: [
        { id: 'merge-a', name: 'A', baseUrl: 'https://merge.example/v1', apiKey: 'sk-m' },
        { id: 'merge-b', name: 'B' },
      ],
      customModelsReplace: true,
    });
    // 1. 只传新数组 → 旧模型必须保留
    await upsertModelSettings({ customModels: [{ id: 'merge-c', name: 'C' }] });
    s = await effective();
    const legacyIds = s.customModels.map((m) => m.id);
    const allIds = s.endpoints.flatMap((ep) => ep.models.map((m) => m.id));
    console.log('1. 只传新模型合并后（所有清单）:', allIds.join(','));
    check('旧模型 merge-a / merge-b 保留', allIds.includes('merge-a') && allIds.includes('merge-b'));
    check('新模型 merge-c 追加', allIds.includes('merge-c'));
    check('旧列 custom_models 包含 merge-a（带独立配置）', legacyIds.includes('merge-a'));

    // 2. 同 id 更新展示名 → 不丢其他模型，不丢独立配置
    await upsertModelSettings({ customModels: [{ id: 'merge-a', name: 'A改名' }] });
    s = await effective();
    const mergeA = s.customModels.find((m) => m.id === 'merge-a');
    check('同 id 更新展示名', mergeA?.name === 'A改名');
    check('改名不丢其他模型', ['merge-a', 'merge-b', 'merge-c'].every((id) => s.endpoints.flatMap((ep) => ep.models.map((m) => m.id)).includes(id)) && s.endpoints.flatMap((ep) => ep.models.map((m) => m.id)).length === 3);
    check('改名不丢独立 API 地址', mergeA?.baseUrl === 'https://merge.example/v1');
    check('改名不丢独立 API Key', mergeA?.apiKey === 'sk-m');

    // 2b. 只更新独立 URL → Key 与展示名保持
    await upsertModelSettings({ customModels: [{ id: 'merge-a', baseUrl: 'https://b.example/v1' }] });
    const mergeA2 = (await effective()).customModels.find((m) => m.id === 'merge-a');
    check('独立 API 地址更新生效', mergeA2?.baseUrl === 'https://b.example/v1');
    check('改 URL 不丢独立 API Key', mergeA2?.apiKey === 'sk-m');
    check('改 URL 不丢展示名', mergeA2?.name === 'A改名');
    check('改 URL 迁走后，旧参数自动建的空接入点被清理（不留孤儿）', !(await effective()).endpoints.some((ep) => ep.baseUrl === 'https://merge.example/v1'));

    // 2c. 空串 = 清除该字段：清掉独立 Key（回退全局），URL 仍在
    await upsertModelSettings({ customModels: [{ id: 'merge-a', apiKey: '' }] });
    const mergeA3 = (await effective()).customModels.find((m) => m.id === 'merge-a');
    check('空串清除独立 API Key → 归入「原地址 + 全局 Key」的接入点', mergeA3?.baseUrl === 'https://b.example/v1' && mergeA3?.apiKey === 'sk-global');
    check('清 Key 不丢独立 API 地址', mergeA3?.baseUrl === 'https://b.example/v1');
    s = await effective();
    const afterClear = s.endpoints.find((ep) => ep.baseUrl === 'https://b.example/v1');
    check('清 Key 后模型归入「原地址 + 全局 Key」的接入点', afterClear?.apiKey === 'sk-global' && afterClear.models.some((m) => m.id === 'merge-a'));

    // 3. 按 id 删除 → 只删目标
    await upsertModelSettings({ customModelsRemove: ['merge-c'] });
    const ids3 = (await effective()).endpoints.flatMap((ep) => ep.models.map((m) => m.id));
    console.log('3. 删除 merge-c 后:', ids3.join(','));
    check('删除生效', !ids3.includes('merge-c'));
    check('其余保留', ids3.includes('merge-a') && ids3.includes('merge-b'));

    // 4. 分类合并 + unset
    await upsertModelSettings({ modelCategories: { 'merge-a': 'eval' }, modelCategoriesUnset: ['merge-b'] });
    const row4 = await queryOne<Record<string, unknown>>(`select model_categories from jotl97ayswo1_model_settings where key = 'default'`);
    const cats = (row4?.model_categories ?? {}) as Record<string, string>;
    console.log('4. 分类:', JSON.stringify(cats));
    check('分类更新生效', cats['merge-a'] === 'eval');
    check('分类 unset 生效', !('merge-b' in cats));

    // 5. customModelsReplace 整包替换清单（接入点本身保留）
    await upsertModelSettings({ customModels: [{ id: 'only' }], customModelsReplace: true });
    s = await effective();
    check('整包替换生效（只剩 only）', s.endpoints.flatMap((ep) => ep.models.map((m) => m.id)).join(',') === 'only');
    // 接入点本身保留：显式建的 ep-a（含 Key）+ 默认接入点。「b.example + 全局 Key」那个是旧参数改地址时自动建的，
    // 模型迁走后已按规则清理（见 2c），不应再出现。
    check('整包替换后接入点与 Key 保留', s.endpoints.length === 2 && s.endpoints.some((ep) => ep.id === 'ep-a' && ep.baseUrl === 'https://a.example/v1' && ep.apiKey === 'sk-a'));
    check('旧参数自动建、且已无模型的接入点已被清理', !s.endpoints.some((ep) => ep.baseUrl === 'https://b.example/v1'));

    // 6. 不传 customModels 时不动清单
    await upsertModelSettings({ disabledModels: ['keep-2'] });
    check('只改 disabledModels 时模型清单不变', (await effective()).endpoints.flatMap((ep) => ep.models.map((m) => m.id)).join(',') === 'only');

    // ===== B. 新参数 apiEndpoints =====
    console.log('B. 新参数 apiEndpoints');
    await upsertModelSettings({
      apiEndpoints: [{ name: '新网关', baseUrl: 'https://new.example', apiKey: 'sk-new' }],
    });
    s = await effective();
    const added = s.endpoints.find((ep) => ep.baseUrl === 'https://new.example/v1');
    check('不带 id 新增接入点（地址归一化、tier=dedicated）', Boolean(added) && added?.rateLimitTier === 'dedicated' && added?.name === '新网关');
    check('新增不影响已有接入点', s.endpoints.some((ep) => ep.id === 'ep-a' && ep.apiKey === 'sk-a'));
    check('新增接入点在旧列上不可见（无手动模型）', !s.customModels.some((m) => m.baseUrl === 'https://new.example/v1'));

    await upsertModelSettings({ apiEndpoints: [{ id: added!.id, apiKey: '' }] });
    check('清空接入点 Key', (await effective()).endpoints.find((ep) => ep.id === added!.id)?.apiKey === '');

    await upsertModelSettings({ apiEndpoints: [{ id: added!.id, models: [{ id: 'm1', name: 'M1' }] }] });
    s = await effective();
    const ep1 = s.endpoints.find((ep) => ep.id === added!.id);
    check('接入点手动清单整包替换', ep1?.models.length === 1 && ep1.models[0].id === 'm1');
    check('非默认接入点的手动模型投影到旧列 custom_models（带 baseUrl/apiKey）', s.customModels.some((m) => m.id === 'm1' && m.baseUrl === 'https://new.example/v1'));

    await upsertModelSettings({ apiEndpoints: [{ id: added!.id, models: [{ id: 'm2' }] }] });
    check('清单再次整包替换', (await effective()).endpoints.find((ep) => ep.id === added!.id)?.models.map((m) => m.id).join(',') === 'm2');

    await upsertModelSettings({ apiEndpointsRemove: [added!.id] });
    s = await effective();
    check('删除接入点', !s.endpoints.some((ep) => ep.id === added!.id));
    check('删除接入点后它的手动模型随之消失', !s.customModels.some((m) => m.id === 'm2'));

    await upsertModelSettings({ apiEndpoints: [{ id: 'ep-a', isDefault: true }] });
    s = await effective();
    check('设为默认 → 原默认取消、恰好一个', s.endpoints.filter((ep) => ep.isDefault).length === 1 && s.endpoints.find((ep) => ep.id === 'ep-a')?.isDefault === true);
    check('默认接入点变化同步到旧列 base_url / api_key', s.baseUrl === 'https://a.example/v1' && s.apiKey === 'sk-a');
    const defaultRow = await stored();
    check('旧列 base_url / api_key 已同步落库', defaultRow.base_url === 'https://a.example/v1' && defaultRow.api_key === 'sk-a');

    // 并发：两次同时合入不同接入点，结果都保留（事务 + 行锁）
    await Promise.all([
      upsertModelSettings({ apiEndpoints: [{ name: '并发1', baseUrl: 'https://c1.example/v1', apiKey: 'k1' }] }),
      upsertModelSettings({ apiEndpoints: [{ name: '并发2', baseUrl: 'https://c2.example/v1', apiKey: 'k2' }] }),
    ]);
    s = await effective();
    check('并发写入两个接入点都保留', s.endpoints.some((ep) => ep.baseUrl === 'https://c1.example/v1') && s.endpoints.some((ep) => ep.baseUrl === 'https://c2.example/v1'));

    console.log(failed === 0 ? 'PASS（全部通过）' : `FAIL（${failed} 项未通过）`);
  } finally {
    await restoreModelSettingsSnapshot(snap);
    resetModelGatewayCache();
    const after = await stored();
    console.log('已还原真实配置, api_endpoints（脱敏）:', shape(after.api_endpoints), '| custom_models 条数:', Array.isArray(after.custom_models) ? after.custom_models.length : 'n/a');
  }
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('ERR', e instanceof Error ? e.message : e);
  process.exit(1);
});
