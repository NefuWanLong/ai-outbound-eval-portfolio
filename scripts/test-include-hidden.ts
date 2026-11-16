// 自测 includeDisabled：隐藏模型在 includeDisabled=true 时应保留并标记 disabled
import { queryOne } from '../lib/db';
import { listAvailableModels, resetModelGatewayCache } from '../lib/model-gateway';

async function main() {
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

  // 还原
  await queryOne(
    `update jotl97ayswo1_model_settings set custom_models = '[]'::jsonb, disabled_models = '[]'::jsonb, updated_at = now() where key = 'default'`
  );
  resetModelGatewayCache();
  console.log('restored');
}

main().catch((error) => {
  console.error('FAIL', error);
  process.exit(1);
});
