// 测试脚本共用：model_settings 真实配置的快照 / 还原。
// ⚠️ 会改写 model_settings 的自测脚本必须：开始前 loadSnapshot()，结束（含失败）后 restoreSnapshot()，
//    严格还原快照，绝不硬编码清空。api_endpoints 也必须一起还原——否则新写入层落库的接入点列表会残留，
//    把旧列的惰性投影绕过去。
import { queryOne } from '../lib/db';
import { resetModelGatewayCache } from '../lib/model-gateway';

export type ModelSettingsSnapshot = {
  baseUrl: unknown;
  apiKey: unknown;
  customModels: unknown;
  disabledModels: unknown;
  modelCategories: unknown;
  modelDisplayNames: unknown;
  discoveredModelsRemoved: unknown;
  apiEndpoints: unknown;
};

export async function loadModelSettingsSnapshot(): Promise<ModelSettingsSnapshot> {
  const row = await queryOne<Record<string, unknown>>(
    `select base_url, api_key, custom_models, disabled_models, model_categories, model_display_names, discovered_models_removed, api_endpoints
       from jotl97ayswo1_model_settings where key = 'default'`
  );
  return {
    baseUrl: row?.base_url ?? null,
    apiKey: row?.api_key ?? null,
    customModels: row?.custom_models ?? [],
    disabledModels: row?.disabled_models ?? [],
    modelCategories: row?.model_categories ?? {},
    modelDisplayNames: row?.model_display_names ?? {},
    discoveredModelsRemoved: row?.discovered_models_removed ?? {},
    apiEndpoints: row?.api_endpoints ?? [],
  };
}

export async function restoreModelSettingsSnapshot(snap: ModelSettingsSnapshot): Promise<void> {
  await queryOne(
    `update jotl97ayswo1_model_settings
     set base_url = coalesce($1, base_url),
         api_key = coalesce($2, api_key),
         custom_models = coalesce($3::jsonb, '[]'::jsonb),
         disabled_models = coalesce($4::jsonb, '[]'::jsonb),
         model_categories = coalesce($5::jsonb, '{}'::jsonb),
         model_display_names = coalesce($6::jsonb, '{}'::jsonb),
         discovered_models_removed = coalesce($7::jsonb, '{}'::jsonb),
         api_endpoints = coalesce($8::jsonb, '[]'::jsonb),
         updated_at = now()
     where key = 'default'`,
    [
      typeof snap.baseUrl === 'string' ? snap.baseUrl : null,
      typeof snap.apiKey === 'string' ? snap.apiKey : null,
      JSON.stringify(snap.customModels ?? []),
      JSON.stringify(snap.disabledModels ?? []),
      JSON.stringify(snap.modelCategories ?? {}),
      JSON.stringify(snap.modelDisplayNames ?? {}),
      JSON.stringify(snap.discoveredModelsRemoved ?? {}),
      JSON.stringify(snap.apiEndpoints ?? []),
    ]
  );
  resetModelGatewayCache();
}
