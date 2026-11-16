import { queryOne } from '../lib/db';
import { getModelApiSettings, listAvailableModels, resetModelGatewayCache } from '../lib/model-gateway';

async function main() {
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

  await queryOne(
    `update jotl97ayswo1_model_settings set custom_models = '[]'::jsonb, disabled_models = '[]'::jsonb, updated_at = now() where key = 'default'`
  );
  resetModelGatewayCache();
  console.log('restored');
  process.exit(0);
}

main().catch((e) => {
  console.error('ERR', e instanceof Error ? e.message : e);
  process.exit(1);
});
