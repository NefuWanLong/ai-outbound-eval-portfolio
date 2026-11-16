import { queryOne } from './db';

/**
 * 模型配置（jotl97ayswo1_model_settings）写入层。
 *
 * 🔴 custom_models 是「合并语义」而不是整包替换（2026-11-16 覆盖丢模型事故的修复）：
 * - 传 customModels（jsonb 数组）＝ 按 id 合入：新 id 追加到末尾、同 id **字段级合并**
 *   （只覆盖传入的字段，未提到的字段原样保留 —— 只改展示名不会覆盖掉该模型的 baseUrl / apiKey），
 *   没提到的旧模型一律保留 —— 所以「只传新数组」的新增 / 脚本直连 API 都不会把之前的模型顶掉。
 * - 字段值传空串（""）或 null ＝ 清除该字段（如清除某模型的独立 API Key，回退全局配置）。
 * - 传 customModelsRemove（jsonb 字符串数组）＝ 按 id 原子删除。
 * - customModelsReplace = true 且传了 customModels ＝ 整包替换（导入完整清单 / 清空场景）。
 * - modelCategories 同为合并语义（传入 key 覆盖同名、未提到 key 保留），删除 key 用 modelCategoriesUnset。
 * - disabledModels 保持整包替换语义（隐藏集合，传了就整体生效）。
 * - 所有字段不传（null）＝ 不修改。
 *
 * 合并在 SQL 内原子完成（UPSERT 单语句），不依赖调用方先读全量再拼，天然无读改写竞态。
 */
export const UPSERT_MODEL_SETTINGS_SQL = `insert into jotl97ayswo1_model_settings (key, base_url, api_key, custom_models, disabled_models, model_categories, updated_at)
       values (
         'default',
         coalesce($1, 'https://model.zhenguanyu.com/v1'),
         coalesce($2, ''),
         coalesce($3::jsonb, '[]'::jsonb),
         coalesce($4::jsonb, '[]'::jsonb),
         coalesce($5::jsonb, '{}'::jsonb),
         now()
       )
       on conflict (key) do update set
         base_url = coalesce($1, jotl97ayswo1_model_settings.base_url),
         api_key = coalesce($2, jotl97ayswo1_model_settings.api_key),
         custom_models = case
           when $3::jsonb is null and $7::jsonb is null then jotl97ayswo1_model_settings.custom_models
           when coalesce($6::boolean, false) and $3::jsonb is not null then (
             select coalesce(jsonb_agg(
               elem - coalesce((
                 select array_agg(e.key)
                 from jsonb_each(elem) as e
                 where e.value = '""'::jsonb or e.value = 'null'::jsonb
               ), array[]::text[])
               order by rn
             ), '[]'::jsonb)
             from jsonb_array_elements($3::jsonb) with ordinality as t(elem, rn)
             where jsonb_typeof(elem) = 'object'
           )
           else (
             select coalesce(jsonb_agg(item order by ord, rn), '[]'::jsonb)
             from (
               select elem as item, 1 as ord, rn
               from jsonb_array_elements(jotl97ayswo1_model_settings.custom_models) with ordinality as t(elem, rn)
               where not exists (
                 select 1 from jsonb_array_elements(coalesce($3::jsonb, '[]'::jsonb)) as u(uelem)
                 where uelem->>'id' = elem->>'id'
               )
               and not exists (
                 select 1 from jsonb_array_elements_text(coalesce($7::jsonb, '[]'::jsonb)) as r(rid)
                 where rid = elem->>'id'
               )
               union all
               select
                 (coalesce(o.elem, '{}'::jsonb) || v.elem)
                   - coalesce((
                       select array_agg(e.key)
                       from jsonb_each(v.elem) as e
                       where e.value = '""'::jsonb or e.value = 'null'::jsonb
                     ), array[]::text[]) as item,
                 2 as ord,
                 v.rn
               from jsonb_array_elements(coalesce($3::jsonb, '[]'::jsonb)) with ordinality as v(elem, rn)
               left join jsonb_array_elements(jotl97ayswo1_model_settings.custom_models) with ordinality as o(elem, rn2)
                 on o.elem->>'id' = v.elem->>'id'
               where jsonb_typeof(v.elem) = 'object'
             ) merged
           )
         end,
         disabled_models = coalesce($4::jsonb, jotl97ayswo1_model_settings.disabled_models),
         model_categories = (jotl97ayswo1_model_settings.model_categories || coalesce($5::jsonb, '{}'::jsonb))
                           - coalesce($8::text[], array[]::text[]),
         updated_at = now()`;

export interface UpsertModelSettingsParams {
  /** 不传保持不变 */
  baseUrl?: string | null;
  /** 不传保持不变 */
  apiKey?: string | null;
  /** 合并语义：按 id 字段级合入，不删旧模型、不覆盖未提到的字段 */
  customModels?: unknown[] | null;
  /** 整包替换语义 */
  disabledModels?: unknown[] | null;
  /** 合并语义：传入 key 覆盖同名 */
  modelCategories?: Record<string, unknown> | null;
  /** true 时 customModels 整包替换 */
  customModelsReplace?: boolean;
  /** 按 id 删除自定义模型 */
  customModelsRemove?: string[] | null;
  /** 删除这些 key 的模型分类 */
  modelCategoriesUnset?: string[] | null;
}

export async function upsertModelSettings(params: UpsertModelSettingsParams) {
  await queryOne(UPSERT_MODEL_SETTINGS_SQL, [
    params.baseUrl ?? null,
    params.apiKey ?? null,
    params.customModels ? JSON.stringify(params.customModels) : null,
    params.disabledModels ? JSON.stringify(params.disabledModels) : null,
    params.modelCategories ? JSON.stringify(params.modelCategories) : null,
    params.customModelsReplace === true,
    params.customModelsRemove && params.customModelsRemove.length > 0
      ? JSON.stringify(params.customModelsRemove)
      : null,
    params.modelCategoriesUnset ?? null,
  ]);
}
