import { NextResponse } from 'next/server';
import { guardAdmin } from '@/lib/current-user';
import { resolveEndpointForModel, runChat } from '@/lib/model-gateway';

export async function POST(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  try {
    const body = await request.json();
    const model = String(body.model || '').trim();
    if (!model) return NextResponse.json({ error: 'model is required' }, { status: 400 });

    const route = await resolveEndpointForModel(model);
    if (body.endpointId && String(body.endpointId) !== route.endpoint.id) {
      return NextResponse.json({ error: '模型归属接入点已变化，请刷新列表后重试' }, { status: 409 });
    }

    const result = await runChat({
      model,
      systemPrompt: '只回复 OK，不要输出其它内容。',
      messages: [{ role: 'user', content: '连通性测试' }],
      reasoningEffort: 'minimal',
    });

    return NextResponse.json({ ok: true, latencyMs: result.latencyMs });
  } catch (error) {
    const message = error instanceof Error ? error.message : '模型调用失败';
    return NextResponse.json({ ok: false, error: message.slice(0, 300) }, { status: 502 });
  }
}
