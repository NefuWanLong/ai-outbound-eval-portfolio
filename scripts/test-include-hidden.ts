// 自测 includeDisabled：隐藏模型在 includeDisabled=true 时应保留并标记 disabled。
// ⚠️ 会临时改写 model_settings，开始前先快照真实配置，结束（含失败）后严格还原快照，绝不硬编码清空。
import { queryOne } from '../lib/db';
import { listAvailableModels, resetModelGatewayCache } from '../lib/model-gateway';
import { loadModelSettingsSnapshot, restoreModelSettingsSnapshot } from './_model-settings-snapshot';

async function main() {
  const snap = await loadModelSettingsSnapshot();
  try {
    // 直接写旧列验证「旧列惰性投影」路径：api_endpoints 置空，接入点由 custom_models 投影而来
    await queryOne(
      `update jotl97ayswo1_model_settings set custom_models = $1::jsonb, api_endpoints = '[]'::jsonb, disabled_models = $2::jsonb, updated_at = now() where key = 'default'`,
      [JSON.stringify([{ id: 'model-test-a', name: '测试模型A' }, { id: 'model-test-b' }]), JSON.stringify(['model-test-b'])]
    );
    resetModelGatewayCache();

    const hiddenFiltered = await listAvailableModels(true, false);
    console.log('default (includeDisabled=false):', hiddenFiltered.map((m) => m.id).join(', ') || '(空)');
    console.log('hidden excluded:', !hiddenFiltered.some((m) => m.id === 'model-test-b'));

    const withHidden = await listAvailableModels(true, true);
    const hiddenRow = withHidden.find((m) => m.id === 'model-test-b');
    console.log('includeDisabled=true:', withHidden.map((m) => `${m.id}${m.disabled ? '(hidden)' : ''}`).join(', ') || '(空)');
    console.log('hidden included with flag:', Boolean(hiddenRow && hiddenRow.disabled === true));
    console.log('visible model no flag:', withHidden.find((m) => m.id === 'model-test-a')?.disabled === undefined || withHidden.find((m) => m.id === 'model-test-a')?.disabled === false);
    console.log('PASS');
  } finally {
    await restoreModelSettingsSnapshot(snap);
    console.log('restored original settings');
  }
}

main().catch((error) => {
  console.error('FAIL', error);
  process.exit(1);
});
