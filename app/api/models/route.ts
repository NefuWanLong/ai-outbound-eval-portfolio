import { NextResponse } from 'next/server';
import { listAvailableModels } from '@/lib/model-gateway';
import { guardMember } from '@/lib/current-user';

// 模型列表：服务端带 MODEL_API_KEY 查询模型平台 /models，key 不下发到浏览器。
export async function GET(request: Request) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { searchParams } = new URL(request.url);
  const force = searchParams.get('refresh') === '1';

  try {
    const models = await listAvailableModels(force);
    return NextResponse.json({ models, count: models.length });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : '加载模型列表失败', models: [] },
      { status: 502 }
    );
  }
}
