import { NextResponse } from 'next/server';
import { guardAdmin } from '@/lib/current-user';
import { listAvailableModels, resetModelGatewayCache, getModelApiSettings } from '@/lib/model-gateway';

// 测试模型 API 连通性：拉一次 /models 看是否可达。
// 可传 baseUrl / apiKey 测试待保存的配置（缺省用已保存的生效配置）。
export async function POST(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  let body: Record<string, unknown> = {};
  try {
    body = await request.json();
  } catch {
    // 空 body = 用当前生效配置测试
  }

  const overrideBaseUrl = body.baseUrl !== undefined ? String(body.baseUrl || '').trim() : undefined;
  const overrideApiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : undefined;

  try {
    // 有待测的临时配置时，先不落库、通过环境变量旁路不合适 → 简化为：
    // 仅当覆盖值与已保存值不同时，暂存为 env 之外的临时测试（直接 fetch）。
    if (overrideBaseUrl !== undefined || overrideApiKey !== undefined) {
      const current = await getModelApiSettings(true);
      const baseUrl = (overrideBaseUrl || current.baseUrl).replace(/\/$/, '');
      const normalizedBase = baseUrl.endsWith('/v1') ? baseUrl : `${baseUrl}/v1`;
      const apiKey = overrideApiKey !== undefined ? overrideApiKey : current.apiKey;
      if (!apiKey) {
        return NextResponse.json({ ok: false, error: 'API Key 为空，无法测试连接' }, { status: 400 });
      }
      const response = await fetch(`${normalizedBase}/models`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(15_000),
      });
      const text = await response.text();
      if (!response.ok) {
        return NextResponse.json({
          ok: false,
          error: `模型接口 ${response.status}: ${text.slice(0, 300)}`,
        });
      }
      let count = 0;
      try {
        const payload = JSON.parse(text) as { data?: unknown[] };
        count = Array.isArray(payload.data) ? payload.data.length : 0;
      } catch {
        // 非 JSON 也视为连通
      }
      return NextResponse.json({ ok: true, count, baseUrl: normalizedBase });
    }

    // 未传覆盖值：测当前生效配置（强制刷新缓存）
    resetModelGatewayCache();
    const models = await listAvailableModels(true);
    return NextResponse.json({ ok: true, count: models.length });
  } catch (error) {
    return NextResponse.json({
      ok: false,
      error: error instanceof Error ? error.message : '连接测试失败',
    });
  }
}
