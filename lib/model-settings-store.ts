import { getPool } from './db';
import {
  applyEndpointParams,
  endpointsFromRow,
  projectEndpointsToLegacyColumns,
  type UpsertModelSettingsParams,
} from './model-endpoints';

/**
 * 模型配置（jotl97ayswo1_model_settings）写入层。合并语义、旧参数映射等纯计算见 lib/model-endpoints.ts。
 *
 * 真源是 api_endpoints（API 接入点列表：地址 + Key + 该接入点下的手动模型）。
 * 每次写入在**同一个连接的同一个事务**里完成：
 *   1. select … for update 锁行 —— 锁持有到 commit，并发的写入会串行化，合并结果不会被覆盖。
 *   2. 以**被锁的这一行**为基线计算新列表：api_endpoints 非空取它，否则取旧列
 *      （base_url / api_key / custom_models）的投影 —— 管理员首次保存时旧数据自然完成迁移，
 *      不需要单独的数据迁移脚本。
 *   3. 写回 api_endpoints，并把旧列投影同步（默认接入点 → base_url / api_key；
 *      其余接入点的手动模型 → custom_models），代码回滚后旧构建仍可读。
 */

export type { UpsertModelSettingsParams } from './model-endpoints';

type SettingsRow = {
  base_url: string | null;
  api_key: string | null;
  custom_models: unknown;
  disabled_models: unknown;
  model_categories: unknown;
  model_display_names: unknown;
  discovered_models_removed: unknown;
  api_endpoints: unknown;
};

function normalizeDisabledModels(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item).trim()).filter(Boolean);
}

export async function upsertModelSettings(params: UpsertModelSettingsParams): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query('begin');
    // 行锁持有到 commit：并发的写入在这里排队，合并不会被覆盖
    const locked = await client.query<SettingsRow>(
      `select base_url, api_key, custom_models, disabled_models, model_categories, model_display_names, discovered_models_removed, api_endpoints
         from jotl97ayswo1_model_settings where key = 'default' for update`
    );
    const row = locked.rows[0] ?? null;

    // 基线 = 被锁的这一行：api_endpoints 非空取它，否则旧列投影（见 endpointsFromRow）
    const current = endpointsFromRow(row);
    const endpoints = applyEndpointParams(current, params);
    const legacy = projectEndpointsToLegacyColumns(endpoints);

    const disabledModels = Array.isArray(params.disabledModels)
      ? normalizeDisabledModels(params.disabledModels)
      : normalizeDisabledModels(row?.disabled_models);
    const categories: Record<string, unknown> = { ...((row?.model_categories as Record<string, unknown> | null) ?? {}) };
    if (params.modelCategories && typeof params.modelCategories === 'object') {
      for (const key of Object.keys(params.modelCategories)) categories[key] = params.modelCategories[key];
    }
    if (Array.isArray(params.modelCategoriesUnset)) {
      for (const key of params.modelCategoriesUnset) delete categories[key];
    }
    // 自动发现模型的展示名覆盖：合并语义，同 modelCategories
    const displayNames: Record<string, unknown> = {
      ...((row?.model_display_names as Record<string, unknown> | null) ?? {}),
    };
    if (params.modelDisplayNames && typeof params.modelDisplayNames === 'object') {
      for (const key of Object.keys(params.modelDisplayNames)) displayNames[key] = params.modelDisplayNames[key];
    }
    if (Array.isArray(params.modelDisplayNamesUnset)) {
      for (const key of params.modelDisplayNamesUnset) delete displayNames[key];
    }
    // 已移除的自动发现模型排除清单：合并语义；unset = 恢复（重新参与自动发现）。
    // 值恒为 true，直传布尔即视为移除；set 与 unset 同批提交时 unset 生效在后（先移除再恢复不冲突）
    const removedDiscovered: Record<string, unknown> = {
      ...((row?.discovered_models_removed as Record<string, unknown> | null) ?? {}),
    };
    if (params.discoveredModelsRemoved && typeof params.discoveredModelsRemoved === 'object') {
      for (const key of Object.keys(params.discoveredModelsRemoved)) removedDiscovered[key] = true;
    }
    if (Array.isArray(params.discoveredModelsRemovedUnset)) {
      for (const key of params.discoveredModelsRemovedUnset) delete removedDiscovered[key];
    }

    await client.query(
      `insert into jotl97ayswo1_model_settings
         (key, base_url, api_key, custom_models, disabled_models, model_categories, model_display_names, discovered_models_removed, api_endpoints, updated_at)
       values ('default', $1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb, now())
       on conflict (key) do update set
         base_url = excluded.base_url,
         api_key = excluded.api_key,
         custom_models = excluded.custom_models,
         disabled_models = excluded.disabled_models,
         model_categories = excluded.model_categories,
         model_display_names = excluded.model_display_names,
         discovered_models_removed = excluded.discovered_models_removed,
         api_endpoints = excluded.api_endpoints,
         updated_at = now()`,
      [
        legacy.baseUrl,
        legacy.apiKey,
        JSON.stringify(legacy.customModels),
        JSON.stringify(disabledModels),
        JSON.stringify(categories),
        JSON.stringify(displayNames),
        JSON.stringify(removedDiscovered),
        JSON.stringify(endpoints),
      ]
    );
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
