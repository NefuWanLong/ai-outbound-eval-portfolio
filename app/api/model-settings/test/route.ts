import { NextResponse } from 'next/server';
import { guardAdmin } from '@/lib/current-user';
import { resolveEndpointForModel, testModelConnection } from '@/lib/model-gateway';

// 测试某个 API 接入点的连通性：优先拉 /models；非 OpenAI 网关无 /models 时改测 /chat/completions。
// - endpointId：测该接入点（未传的 baseUrl / apiKey 沿用它已保存的值）。
// - baseUrl / apiKey：待保存的编辑值，传入即覆盖（不落库）；都不传 = 测默认接入点。
// - model：按该模型归属的接入点测试（兼容旧页面；显式传入的 baseUrl / apiKey 优先）。
export async function POST(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  let body: Record<string, unknown> = {};
  try {
    body = await request.json();
  } catch {
    // 空 body = 用当前生效配置测试
  }

  let override: { endpointId?: string; baseUrl?: string; apiKey?: string } = {};
  if (body.endpointId !== undefined) override.endpointId = String(body.endpointId || '').trim();
  if (body.baseUrl !== undefined) override.baseUrl = String(body.baseUrl || '').trim();
  if (typeof body.apiKey === 'string') override.apiKey = body.apiKey.trim();

  const modelId = body.model !== undefined ? String(body.model || '').trim() : '';
  if (modelId) {
    // 按模型解析：显式传入的 baseUrl / apiKey 优先（测未保存的编辑值），否则用该模型归属接入点已保存的配置
    const route = await resolveEndpointForModel(modelId);
    override.endpointId = route.endpoint.id;
  }

  const result = await testModelConnection(override);
  if (!result.ok && result.error.includes('API Key 为空')) {
    return NextResponse.json(result, { status: 400 });
  }
  return NextResponse.json(result);
}
