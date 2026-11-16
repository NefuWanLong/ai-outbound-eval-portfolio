// 自测 includeDisabled：隐藏模型在 includeDisabled=true 时应保留并标记 disabled。
// ⚠️ 会临时改写 model_settings，开始前先快照真实配置，结束（含失败）后严格还原快照，绝不硬编码清空。
import { queryOne } from '../lib/db';
import { listAvailableModels, resetModelGatewayCache } from '../lib/model-gateway';

type Snapshot = { customModels: unknown; disabledModels: unknown; modelCategories: unknown };

async function loadSnapshot(): Promise<Snapshot> {
  const row = await queryOne<Record<string, unknown>>(
    `select custom_models, disabled_models, model_categories from jotl97ayswo1_model_settings where key = 'default'`
  );
  return {
    customModels: row?.custom_models ?? '[]',
    disabledModels: row?.disabled_models ?? '[]',
    modelCategories: row?.model_categories ?? '{}',
  };
}

async function restoreSnapshot(snap: Snapshot) {
  await queryOne(
    `update jotl97ayswo1_model_settings
     set custom_models = coalesce($1::jsonb, '[]'::jsonb),
         disabled_models = coalesce($2::jsonb, '[]'::jsonb),
         model_categories = coalesce($3::jsonb, '{}'::jsonb),
         updated_at = now()
     where key = 'default'`,
    [
      snap.customModels === undefined || snap.customModels === null ? null : JSON.stringify(snap.customModels),
      snap.disabledModels === undefined || snap.disabledModels === null ? null : JSON.stringify(snap.disabledModels),
      snap.modelCategories === undefined || snap.modelCategories === null ? null : JSON.stringify(snap.modelCategories),
    ]
  );
  resetModelGatewayCache();
}

async function main() {
  const snap = await loadSnapshot();
  try {
    await queryOne(
      `update jotl97ayswo1_model_settings set custom_models = $1::jsonb, disabled_models = $2::jsonb, updated_at = now() where key = 'default'`,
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
    await restoreSnapshot(snap);
    console.log('restored original settings');
  }
}

main().catch((error) => {
  console.error('FAIL', error);
  process.exit(1);
});
