import { NextResponse } from 'next/server';
import { isReasoningEffort, runEvaluation, type ChatMessage } from '@/lib/model-gateway';
import { guardAdmin } from '@/lib/current-user';

export async function POST(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  try {
    const body = await request.json();
    const model = String(body.model || '').trim();
    if (!model) return NextResponse.json({ error: 'model is required' }, { status: 400 });

    if (!body.systemPrompt || typeof body.systemPrompt !== 'string') {
      return NextResponse.json({ error: 'systemPrompt is required' }, { status: 400 });
    }

    const rawMessages = Array.isArray(body.messages) ? body.messages : null;
    if (!rawMessages || rawMessages.length === 0) {
      return NextResponse.json({ error: 'messages array is required' }, { status: 400 });
    }

    const messages: ChatMessage[] = rawMessages.map((m: Record<string, unknown>) => ({
      role: (m.role as ChatMessage['role']) || 'user',
      content: String(m.content ?? ''),
    }));

    const reasoningEffort = isReasoningEffort(body.reasoningEffort) ? body.reasoningEffort : undefined;

    const result = await runEvaluation({
      model,
      systemPrompt: body.systemPrompt,
      messages,
      reasoningEffort,
    });

    return NextResponse.json({
      ...result,
      generatedText: result.rawModelOutput,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown evaluation error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
