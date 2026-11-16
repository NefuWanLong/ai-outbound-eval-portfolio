// 诊断：当前模型配置下网关 /models 与合并列表的实际状态
import { getModelApiSettings, listAvailableModels, resetModelGatewayCache } from '../lib/model-gateway';

(async () => {
  const s = await getModelApiSettings(true);
  console.log('baseUrl:', s.baseUrl);
  console.log('customModels:', JSON.stringify(s.customModels));
  console.log('disabledModels:', JSON.stringify(s.disabledModels));
  resetModelGatewayCache();
  try {
    const models = await listAvailableModels(true, true);
    console.log('models count:', models.length);
    console.log(models.map((m) => `${m.id}|${m.name}|${m.ownedBy}|${m.disabled ? 'hidden' : 'visible'}`).join('\n') || '(空)');
  } catch (e) {
    console.log('listAvailableModels ERROR:', (e as Error).message);
  }
})().catch((e) => {
  console.error('ERR', e.message);
  process.exit(1);
});
