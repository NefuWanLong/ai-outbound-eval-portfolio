import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { guardAdmin } from '@/lib/current-user';
import { upsertModelSettings } from '@/lib/model-settings-store';
import {
  getModelApiSettings,
  resetModelGatewayCache,
  isModelCategory,
  type CustomModel,
  type ModelCategory,
} from '@/lib/model-gateway';

/** API Key 脱敏：只露前缀和后 4 位，不下发明文 */
function maskKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 6)}****${trimmed.slice(-4)}`;
}

type SettingsRow = {
  base_url: string;
  api_key: string;
  custom_models: unknown;
  disabled_models: unknown;
  model_categories: unknown;
};

function normalizeCustomModels(value: unknown): CustomModel[] {
  if (!Array.isArray(value)) return [];
  const result: CustomModel[] = [];
  for (const raw of value) {
    const item = raw as { id?: unknown; name?: unknown; baseUrl?: unknown; apiKey?: unknown } | null;
    const id = String(item?.id || '').trim();
    if (!id) continue;
    // 字段级合并语义：key 不传 = 保持不变；传空串 = 清除该字段（写入层按 ""/null 剔除 key）
    const model: CustomModel = { id };
    if (item && 'name' in item && item.name != null) model.name = String(item.name).trim();
    if (item && 'baseUrl' in item && item.baseUrl != null) model.baseUrl = String(item.baseUrl).trim();
    if (item && 'apiKey' in item && item.apiKey != null) model.apiKey = String(item.apiKey).trim();
    result.push(model);
  }
  return result;
}

/** 自定义模型对外形态：apiKey 永远脱敏，不下发明文 */
type PublicCustomModel = {
  id: string;
  name?: string;
  baseUrl?: string;
  apiKeyMasked?: string;
  hasKey: boolean;
};

function toPublicCustomModels(models: CustomModel[]): PublicCustomModel[] {
  return models.map((item) => {
    const out: PublicCustomModel = { id: item.id, hasKey: Boolean(item.apiKey) };
    if (item.name) out.name = item.name;
    if (item.baseUrl) out.baseUrl = item.baseUrl;
    if (item.apiKey) out.apiKeyMasked = maskKey(item.apiKey);
    return out;
  });
}

function normalizeDisabledModels(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item).trim()).filter(Boolean);
}

function normalizeModelCategories(value: unknown): Record<string, ModelCategory> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, ModelCategory> = {};
  for (const [id, category] of Object.entries(value as Record<string, unknown>)) {
    const key = String(id).trim();
    if (key && isModelCategory(category)) result[key] = category;
  }
  return result;
}

// 模型配置：读取 / 保存 API 地址、API Key、自定义/隐藏/分类模型（仅管理员）
export async function GET(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  try {
    const [row, effective] = await Promise.all([
      queryOne<SettingsRow>(
        `select base_url, api_key, custom_models, disabled_models, model_categories from jotl97ayswo1_model_settings where key = 'default'`
      ),
      getModelApiSettings(true),
    ]);

    const dbKey = String(row?.api_key || '').trim();
    const envKey = (process.env.MODEL_API_KEY || '').trim();

    return NextResponse.json({
      baseUrl: String(row?.base_url || effective.baseUrl),
      keyMasked: maskKey(effective.apiKey),
      hasKey: Boolean(effective.apiKey),
      keySource: dbKey ? 'db' : (envKey ? 'env' : 'none'),
      customModels: toPublicCustomModels(normalizeCustomModels(row?.custom_models)),
      disabledModels: normalizeDisabledModels(row?.disabled_models),
      modelCategories: normalizeModelCategories(row?.model_categories),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '读取模型配置失败' },
      { status: 500 }
    );
  }
}

// 保存模型配置。字段「不传保持不变」：
// - baseUrl / apiKey：apiKey 传了字符串（含空串）才会覆盖。
// - customModels：🔴 合并语义——按 id 合入（新模型追加、同 id **字段级合并**：只覆盖传入字段，
//   未提到的字段（如该模型独立的 baseUrl / apiKey）原样保留），绝不删除没提到的旧模型；
//   字段传空串（""）＝ 清除该字段（回退全局配置）；要整包替换（如导入完整清单）传 customModelsReplace: true；
//   要删除传 customModelsRemove: [id]。这样「新加模型 / 只改展示名」都不会把模型的独立 API 配置顶掉。
// - modelCategories：合并语义（传入的 key 覆盖同名，未提到的 key 保留）；删除某个分类传 modelCategoriesUnset: [id]。
// - disabledModels：整包替换语义（隐藏集合，传了就整体生效）。
export async function PUT(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  const body = await request.json();
  const baseUrl = body.baseUrl !== undefined ? String(body.baseUrl || '').trim() : undefined;
  const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : undefined;
  const customModels = Array.isArray(body.customModels) ? normalizeCustomModels(body.customModels) : undefined;
  const customModelsReplace = body.customModelsReplace === true;
  const customModelsRemove = Array.isArray(body.customModelsRemove)
    ? body.customModelsRemove.map((item: unknown) => String(item).trim()).filter(Boolean)
    : undefined;
  const disabledModels = Array.isArray(body.disabledModels) ? normalizeDisabledModels(body.disabledModels) : undefined;
  const modelCategories = body.modelCategories !== undefined ? normalizeModelCategories(body.modelCategories) : undefined;
  const modelCategoriesUnset = Array.isArray(body.modelCategoriesUnset)
    ? body.modelCategoriesUnset.map((item: unknown) => String(item).trim()).filter(Boolean)
    : undefined;

  if (baseUrl !== undefined && !baseUrl) {
    return NextResponse.json({ error: 'API 地址不能为空' }, { status: 400 });
  }
  if (customModels) {
    const seen = new Set<string>();
    for (const item of customModels) {
      if (seen.has(item.id)) return NextResponse.json({ error: `自定义模型 ID 重复：${item.id}` }, { status: 400 });
      seen.add(item.id);
    }
  }
  if (body.modelCategories !== undefined) {
    if (!body.modelCategories || typeof body.modelCategories !== 'object' || Array.isArray(body.modelCategories)) {
      return NextResponse.json({ error: '模型分类须为对象：{ "model-id": "generator" | "eval" | "both" }' }, { status: 400 });
    }
    for (const [id, category] of Object.entries(body.modelCategories as Record<string, unknown>)) {
      if (!String(id).trim()) return NextResponse.json({ error: '模型分类的模型 ID 不能为空' }, { status: 400 });
      if (!isModelCategory(category)) {
        return NextResponse.json({ error: `模型 ${id} 的分类值非法：仅支持 generator / eval / both` }, { status: 400 });
      }
    }
  }

  try {
    // 写入层见 lib/model-settings-store.ts：custom_models 在 SQL 内原子合并，
    // 不依赖前端先读全量再拼——并发 / 只传新数组都不会丢旧模型。
    await upsertModelSettings({
      baseUrl,
      apiKey,
      customModels,
      disabledModels,
      modelCategories,
      customModelsReplace,
      customModelsRemove,
      modelCategoriesUnset,
    });
    resetModelGatewayCache();

    const effective = await getModelApiSettings(true);
    return NextResponse.json({
      ok: true,
      baseUrl: effective.baseUrl,
      keyMasked: maskKey(effective.apiKey),
      hasKey: Boolean(effective.apiKey),
      customModels: toPublicCustomModels(effective.customModels),
      disabledModels: effective.disabledModels,
      modelCategories: effective.modelCategories,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '保存模型配置失败' },
      { status: 500 }
    );
  }
}
