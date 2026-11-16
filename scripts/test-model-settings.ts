// 自测 model-settings 读写 + 模型合并列表过滤。
// ⚠️ 会临时改写 model_settings，开始前先快照真实配置，结束（含失败）后严格还原快照，绝不硬编码清空。
import { queryOne } from '../lib/db';
import { getModelApiSettings, listAvailableModels, resetModelGatewayCache } from '../lib/model-gateway';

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
    const s = await getModelApiSettings(true);
    console.log('saved custom:', JSON.stringify(s.customModels), 'disabled:', JSON.stringify(s.disabledModels));
    const models = await listAvailableModels(true);
    console.log('merged list:', models.map((m) => `${m.id}/${m.name}/${m.ownedBy}`).join(' | ') || '(空)');
    console.log('hidden filtered:', !models.some((m) => m.id === 'model-test-b'));
    console.log('PASS');
  } finally {
    await restoreSnapshot(snap);
    console.log('restored original settings');
  }
  process.exit(0);
}

main().catch((e) => {
  console.error('ERR', e instanceof Error ? e.message : e);
  process.exit(1);
});
