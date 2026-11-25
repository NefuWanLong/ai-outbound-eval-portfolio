import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { guardAdmin } from '@/lib/current-user';
import { upsertModelSettings } from '@/lib/model-settings-store';
import { getModelApiSettings, isModelCategory, resetModelGatewayCache, type ModelCategory } from '@/lib/model-gateway';
import type { ModelApiEndpoint } from '@/lib/model-endpoints';

/** API Key 脱敏：只露前缀和后 4 位，不下发明文 */
function maskKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 6)}****${trimmed.slice(-4)}`;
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

/** 接入点对外形态：apiKey 永远脱敏，不下发明文 */
type PublicEndpoint = {
  id: string;
  name: string;
  baseUrl: string;
  apiKeyMasked: string;
  hasKey: boolean;
  models: Array<{ id: string; name?: string }>;
  isDefault: boolean;
  rateLimitTier: ModelApiEndpoint['rateLimitTier'];
};

function toPublicEndpoints(endpoints: ModelApiEndpoint[]): PublicEndpoint[] {
  return endpoints.map((ep) => ({
    id: ep.id,
    name: ep.name,
    baseUrl: ep.baseUrl,
    apiKeyMasked: maskKey(ep.apiKey),
    hasKey: Boolean(ep.apiKey),
    models: ep.models.map((item) => (item.name ? { id: item.id, name: item.name } : { id: item.id })),
    isDefault: Boolean(ep.isDefault),
    rateLimitTier: ep.rateLimitTier,
  }));
}

/** 旧字段兼容：自定义模型的对外形态（非默认接入点手动模型的扁平投影） */
type PublicCustomModel = {
  id: string;
  name?: string;
  baseUrl?: string;
  apiKeyMasked?: string;
  hasKey: boolean;
};

function toPublicCustomModels(
  models: Array<{ id: string; name?: string; baseUrl?: string; apiKey?: string }>
): PublicCustomModel[] {
  return models.map((item) => {
    const out: PublicCustomModel = { id: item.id, hasKey: Boolean(item.apiKey) };
    if (item.name) out.name = item.name;
    if (item.baseUrl) out.baseUrl = item.baseUrl;
    if (item.apiKey) out.apiKeyMasked = maskKey(item.apiKey);
    return out;
  });
}

/** 对外响应：新结构 apiEndpoints + 旧字段（既有页面 / 脚本仍可读） */
async function publicSettings() {
  const [row, effective] = await Promise.all([
    queryOne<{ base_url: string | null; api_key: string | null }>(
      `select base_url, api_key from jotl97ayswo1_model_settings where key = 'default'`
    ),
    // 强制绕过缓存：配置页保存后必须读到最新落库值
    getModelApiSettings(true),
  ]);

  const dbKey = String(row?.api_key || '').trim();
  const envKey = (process.env.MODEL_API_KEY || '').trim();
  return {
    apiEndpoints: toPublicEndpoints(effective.endpoints),
    baseUrl: effective.baseUrl,
    keyMasked: maskKey(effective.apiKey),
    hasKey: Boolean(effective.apiKey),
    keySource: dbKey ? 'db' : (envKey ? 'env' : 'none'),
    customModels: toPublicCustomModels(effective.customModels),
    disabledModels: effective.disabledModels,
    modelCategories: effective.modelCategories,
  };
}

/** 旧字段 customModels 的入参归一化：字段级合并语义（不传 = 保持；空串 = 清除） */
function normalizeCustomModels(
  value: unknown
): Array<{ id: string; name?: string; baseUrl?: string; apiKey?: string }> {
  if (!Array.isArray(value)) return [];
  const result: Array<{ id: string; name?: string; baseUrl?: string; apiKey?: string }> = [];
  for (const raw of value) {
    const item = raw as { id?: unknown; name?: unknown; baseUrl?: unknown; apiKey?: unknown } | null;
    const id = String(item?.id || '').trim();
    if (!id) continue;
    const model: { id: string; name?: string; baseUrl?: string; apiKey?: string } = { id };
    if (item && 'name' in item && item.name != null) model.name = String(item.name).trim();
    if (item && 'baseUrl' in item && item.baseUrl != null) model.baseUrl = String(item.baseUrl).trim();
    if (item && 'apiKey' in item && item.apiKey != null) model.apiKey = String(item.apiKey).trim();
    result.push(model);
  }
  return result;
}

// 模型配置（仅管理员）：读取 API 接入点列表（地址 + Key + 手动模型）、隐藏 / 分类模型
export async function GET(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  try {
    return NextResponse.json(await publicSettings());
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '读取模型配置失败' },
      { status: 500 }
    );
  }
}

// 保存模型配置（仅管理员）。字段「不传 = 保持不变」：
// - apiEndpoints：合并语义——按 id 字段级合入（不传 id = 新增接入点，必须带 baseUrl）；只覆盖传入的字段。
//   - name 传空串 = 回退为地址派生名；baseUrl 变更且未显式改名、原名由地址派生 → 名称跟随。
//   - apiKey 传了字符串才会覆盖（空串 = 清除）；不传 = 沿用已保存的 Key（前端只拿到脱敏值，不必回传）。
//   - models 传了（含空数组）= 整包替换该接入点的手动清单；isDefault: true = 设为默认（原默认自动取消）。
// - apiEndpointsRemove: [id]：按 id 删除接入点；删除默认接入点后，剩余第一个成为默认。
// - apiEndpointsReplace: true + apiEndpoints：整包替换（每条必须带 baseUrl；空列表视为误传、忽略）。
// - 旧字段兼容（仍可写入，写入层负责映射到接入点）：baseUrl / apiKey → 默认接入点；
//   customModels（按 id 字段级合入；空串 = 清除字段）、customModelsReplace、customModelsRemove。
// - modelCategories：合并语义；删除某个分类传 modelCategoriesUnset: [id]。disabledModels：整包替换。
export async function PUT(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  const body = await request.json();

  // ---- 新结构 ----
  const apiEndpoints = Array.isArray(body.apiEndpoints)
    ? (body.apiEndpoints as unknown[]).filter((item) => item && typeof item === 'object')
    : undefined;
  const apiEndpointsReplace = body.apiEndpointsReplace === true;
  const apiEndpointsRemove = Array.isArray(body.apiEndpointsRemove)
    ? body.apiEndpointsRemove.map((item: unknown) => String(item).trim()).filter(Boolean)
    : undefined;

  if (apiEndpoints) {
    const seen = new Set<string>();
    for (const raw of apiEndpoints as Array<Record<string, unknown>>) {
      const id = String(raw.id || '').trim();
      const baseUrl = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : '';
      if (id && seen.has(id)) {
        return NextResponse.json({ error: `接入点 ID 重复：${id}` }, { status: 400 });
      }
      if (id) seen.add(id);
      // 新建接入点必须带地址；已有接入点只改别的字段可以不带
      if (!id && !baseUrl) {
        return NextResponse.json({ error: '新增接入点必须填写 API 地址' }, { status: 400 });
      }
      if (raw.baseUrl !== undefined && raw.baseUrl !== null && !baseUrl) {
        return NextResponse.json({ error: 'API 地址不能为空' }, { status: 400 });
      }
      if (raw.apiKey !== undefined && raw.apiKey !== null && typeof raw.apiKey !== 'string') {
        return NextResponse.json({ error: 'API Key 格式不正确' }, { status: 400 });
      }
      if (raw.models !== undefined && raw.models !== null && !Array.isArray(raw.models)) {
        return NextResponse.json({ error: '接入点模型清单必须是数组' }, { status: 400 });
      }
      for (const key of ['id', 'name', 'baseUrl'] as const) {
        if (raw[key] !== undefined && raw[key] !== null && typeof raw[key] !== 'string') {
          return NextResponse.json({ error: `接入点字段 ${key} 必须是字符串` }, { status: 400 });
        }
      }
    }
  }
  if (apiEndpointsReplace && Array.isArray(body.apiEndpoints) && body.apiEndpoints.length === 0) {
    return NextResponse.json({ error: '接入点列表不能为空' }, { status: 400 });
  }

  // ---- 旧字段（兼容） ----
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
    // 写入层见 lib/model-settings-store.ts：单事务 + 行锁内合并，不依赖前端先读全量再拼——
    // 并发 / 只传一条都不会丢其它接入点或模型。
    await upsertModelSettings({
      apiEndpoints,
      apiEndpointsReplace,
      apiEndpointsRemove,
      baseUrl,
      apiKey,
      customModels,
      customModelsReplace,
      customModelsRemove,
      disabledModels,
      modelCategories,
      modelCategoriesUnset,
    });
    resetModelGatewayCache();

    return NextResponse.json({ ok: true, ...(await publicSettings()) });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '保存模型配置失败' },
      { status: 500 }
    );
  }
}
