import { NextResponse } from 'next/server';
import { guardAdmin } from '@/lib/current-user';
import { testModelConnection } from '@/lib/model-gateway';

// 测试模型 API 连通性：优先拉 /models；非 OpenAI 网关无 /models 时改测 /chat/completions。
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

  const result = await testModelConnection({ baseUrl: overrideBaseUrl, apiKey: overrideApiKey });
  if (!result.ok && result.error.includes('API Key 为空')) {
    return NextResponse.json(result, { status: 400 });
  }
  return NextResponse.json(result);
}
