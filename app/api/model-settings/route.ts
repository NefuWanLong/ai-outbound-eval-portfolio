import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { guardAdmin } from '@/lib/current-user';
import {
  getModelApiSettings,
  resetModelGatewayCache,
  displayModelName,
  type CustomModel,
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
};

function normalizeCustomModels(value: unknown): CustomModel[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const id = String((item as { id?: unknown })?.id || '').trim();
      if (!id) return null;
      const name = String((item as { name?: unknown })?.name || '').trim();
      return name ? { id, name } : { id };
    })
    .filter((item): item is CustomModel => item !== null);
}

function normalizeDisabledModels(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item).trim()).filter(Boolean);
}

// 模型配置：读取 / 保存 API 地址、API Key、自定义与隐藏模型（仅管理员）
export async function GET(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  try {
    const [row, effective] = await Promise.all([
      queryOne<SettingsRow>(
        `select base_url, api_key, custom_models, disabled_models from jotl97ayswo1_model_settings where key = 'default'`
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
      customModels: normalizeCustomModels(row?.custom_models),
      disabledModels: normalizeDisabledModels(row?.disabled_models),
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '读取模型配置失败' },
      { status: 500 }
    );
  }
}

// 保存模型配置。apiKey 传了字符串（含空串）才会覆盖；不传保持不变。
export async function PUT(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  const body = await request.json();
  const baseUrl = body.baseUrl !== undefined ? String(body.baseUrl || '').trim() : undefined;
  const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : undefined;
  const customModels = Array.isArray(body.customModels) ? normalizeCustomModels(body.customModels) : undefined;
  const disabledModels = Array.isArray(body.disabledModels) ? normalizeDisabledModels(body.disabledModels) : undefined;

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

  try {
    // 注意：PostgreSQL 在 ON CONFLICT 之前会先按 VALUES 构造待插入行，
    // 显式 NULL 会撞 NOT NULL 约束（ON CONFLICT 只兜唯一键冲突）。
    // 所以 INSERT 侧必须 coalesce 兜底默认值；ON CONFLICT 侧保持「不传就不改」语义。
    await queryOne(
      `insert into jotl97ayswo1_model_settings (key, base_url, api_key, custom_models, disabled_models, updated_at)
       values (
         'default',
         coalesce($1, 'https://model.zhenguanyu.com/v1'),
         coalesce($2, ''),
         coalesce($3::jsonb, '[]'::jsonb),
         coalesce($4::jsonb, '[]'::jsonb),
         now()
       )
       on conflict (key) do update set
         base_url = coalesce($1, jotl97ayswo1_model_settings.base_url),
         api_key = coalesce($2, jotl97ayswo1_model_settings.api_key),
         custom_models = coalesce($3::jsonb, jotl97ayswo1_model_settings.custom_models),
         disabled_models = coalesce($4::jsonb, jotl97ayswo1_model_settings.disabled_models),
         updated_at = now()`,
      [
        baseUrl ?? null,
        apiKey ?? null,
        customModels ? JSON.stringify(customModels) : null,
        disabledModels ? JSON.stringify(disabledModels) : null,
      ]
    );
    resetModelGatewayCache();

    const effective = await getModelApiSettings(true);
    return NextResponse.json({
      ok: true,
      baseUrl: effective.baseUrl,
      keyMasked: maskKey(effective.apiKey),
      hasKey: Boolean(effective.apiKey),
      customModels: effective.customModels.map((item) => ({
        id: item.id,
        name: item.name || displayModelName(item.id),
      })),
      disabledModels: effective.disabledModels,
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '保存模型配置失败' },
      { status: 500 }
    );
  }
}
