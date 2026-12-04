// 自测：自动发现模型的展示名覆盖（model_display_names）+ 保存语义。
// ⚠️ 开始前快照真实配置，结束（含失败）后严格还原。
import { queryOne } from '../lib/db';
import { getModelApiSettings, listAvailableModels, resetModelGatewayCache } from '../lib/model-gateway';
import { loadModelSettingsSnapshot, restoreModelSettingsSnapshot } from './_model-settings-snapshot';
import { upsertModelSettings } from '../lib/model-settings-store';

async function main() {
  const snap = await loadModelSettingsSnapshot();
  try {
    // 记录当前真实模型列表，找一个自动发现模型做改名实验
    const before = await listAvailableModels(true);
    const discovered = before.find((m) => m.source === 'discovered');
    if (!discovered) {
      console.log('SKIP: 当前配置没有自动发现模型，无法验证覆盖');
      return;
    }
    console.log('target discovered model:', discovered.id, 'current name:', discovered.name);

    // 1) 写入展示名覆盖（合并语义，不得影响其它字段）
    await upsertModelSettings({ modelDisplayNames: { [discovered.id]: '内部视觉大模型' } });
    resetModelGatewayCache();

    const s = await getModelApiSettings(true);
    console.log('displayNames in settings:', JSON.stringify(s.modelDisplayNames));

    const after1 = await listAvailableModels(true);
    const renamed = after1.find((m) => m.id === discovered.id);
    console.log('after rename:', renamed?.name, '| source still:', renamed?.source);
    if (renamed?.name !== '内部视觉大模型') throw new Error('展示名覆盖未生效');
    if (renamed?.source !== 'discovered') throw new Error('来源被错误改变（不应进手动清单）');

    // 2) 手动模型的展示名优先级：覆盖表 > 手动清单名（同名也生效，不改变来源）
    const manualModel = before.find((m) => m.source === 'manual');
    if (manualModel) {
      await upsertModelSettings({ modelDisplayNames: { [manualModel.id]: '手动模型自定义名' } });
      resetModelGatewayCache();
      const after2 = await listAvailableModels(true);
      const m = after2.find((item) => item.id === manualModel.id);
      console.log('manual override:', m?.name, '| source:', m?.source);
      if (m?.name !== '手动模型自定义名') throw new Error('手动模型展示名覆盖未生效');
      if (m?.source !== 'manual') throw new Error('手动来源被错误改变');
    }

    // 3) unset：清除覆盖后回退
    await upsertModelSettings({ modelDisplayNamesUnset: [discovered.id] });
    resetModelGatewayCache();
    const s3 = await getModelApiSettings(true);
    console.log('after unset:', JSON.stringify(s3.modelDisplayNames));
    if (s3.modelDisplayNames[discovered.id]) throw new Error('unset 未删除 key');

    // 4) 合并语义：写入一个 key 不会清掉已有 key
    await upsertModelSettings({ modelDisplayNames: { 'aa-test-1': '模型一' } });
    await upsertModelSettings({ modelDisplayNames: { 'bb-test-2': '模型二' } });
    resetModelGatewayCache();
    const s4 = await getModelApiSettings(true);
    if (s4.modelDisplayNames['aa-test-1'] !== '模型一' || s4.modelDisplayNames['bb-test-2'] !== '模型二') {
      throw new Error(`合并语义失败：${JSON.stringify(s4.modelDisplayNames)}`);
    }
    console.log('merge semantics OK:', JSON.stringify(s4.modelDisplayNames));
    console.log('PASS');
  } finally {
    await restoreModelSettingsSnapshot(snap);
    console.log('restored original settings');
  }
  process.exit(0);
}

main().catch((e) => {
  console.error('ERR', e instanceof Error ? e.message : e);
  process.exit(1);
});
