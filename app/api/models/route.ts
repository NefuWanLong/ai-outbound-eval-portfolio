import { NextResponse } from 'next/server';
import { listAvailableModels, listEndpointModelErrors } from '@/lib/model-gateway';
import { guardMember } from '@/lib/current-user';
import { isLocalMockMode, mockModels } from '@/lib/mock-data';

// 模型列表：服务端按「API 接入点」逐个拉模型平台 GET /models（自动发现），再与各接入点的手动模型清单取并集。
// Key 只在服务端使用，不下发到浏览器。
// 响应：{ models, count, endpointErrors } —— models 元素自带 endpointId / source，供配置页展示归属与来源；
// endpointErrors = 本轮自动发现失败的接入点（单个接入点失败不影响其它接入点的模型）。
export async function GET(request: Request) {
  const denied = await guardMember(request);
  if (denied) return denied;

  if (isLocalMockMode()) return NextResponse.json({ models: mockModels, count: mockModels.length, endpointErrors: [] });

  const { searchParams } = new URL(request.url);
  const force = searchParams.get('refresh') === '1';
  // includeHidden=1：返回含隐藏模型（标记 disabled），供「模型配置」页恢复隐藏；
  // 默认过滤隐藏模型（评测下拉等场景用）。
  const includeHidden = searchParams.get('includeHidden') === '1';

  try {
    const models = await listAvailableModels(force, includeHidden);
    return NextResponse.json({ models, count: models.length, endpointErrors: await listEndpointModelErrors() });
  } catch (error) {
    // 全部接入点都失败时 listAvailableModels 会抛错：仍把逐接入点的错误带回去，配置页能指出是哪个接入点坏了
    const endpointErrors = await listEndpointModelErrors().catch(() => []);
    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : '加载模型列表失败',
        models: [],
        endpointErrors,
      },
      { status: 502 }
    );
  }
}
