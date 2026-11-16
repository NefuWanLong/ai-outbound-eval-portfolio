import { NextResponse } from 'next/server';
import { guardAdmin } from '@/lib/current-user';
import { getModelApiSettings, testModelConnection } from '@/lib/model-gateway';

// 测试模型 API 连通性：优先拉 /models；非 OpenAI 网关无 /models 时改测 /chat/completions。
// 可传 baseUrl / apiKey 测试待保存的配置（缺省用已保存的生效配置）。
// 传 model（自定义模型 ID）＝ 按该模型的独立 baseUrl / apiKey 解析后测试（字段缺省回退全局配置）。
export async function POST(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  let body: Record<string, unknown> = {};
  try {
    body = await request.json();
  } catch {
    // 空 body = 用当前生效配置测试
  }

  let overrideBaseUrl = body.baseUrl !== undefined ? String(body.baseUrl || '').trim() : undefined;
  let overrideApiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : undefined;

  const modelId = body.model !== undefined ? String(body.model || '').trim() : '';
  if (modelId) {
    // 按模型解析：显式传入的 baseUrl / apiKey 优先（测未保存的编辑值），否则用该模型已保存的独立配置，再回退全局
    const settings = await getModelApiSettings(true);
    const custom = settings.customModels.find((item) => item.id === modelId);
    if (overrideBaseUrl === undefined) overrideBaseUrl = custom?.baseUrl || settings.baseUrl;
    if (overrideApiKey === undefined) overrideApiKey = custom?.apiKey || settings.apiKey;
  }

  const result = await testModelConnection({ baseUrl: overrideBaseUrl, apiKey: overrideApiKey });
  if (!result.ok && result.error.includes('API Key 为空')) {
    return NextResponse.json(result, { status: 400 });
  }
  return NextResponse.json(result);
}
