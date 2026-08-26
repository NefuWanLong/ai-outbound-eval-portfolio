import { NextResponse } from 'next/server';
import { isReasoningEffort, runChat, type ChatMessage, type Provider } from '@/lib/model-gateway';
import { guardAdmin } from '@/lib/current-user';

const VALID_PROVIDERS = new Set<Provider>(['codex', 'claude']);

function normalizeMessages(value: unknown): ChatMessage[] | null {
  if (!Array.isArray(value)) return null;
  const messages: ChatMessage[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') return null;
    const role = (item as { role?: unknown }).role;
    const content = (item as { content?: unknown }).content;
    if (role !== 'user' && role !== 'assistant') return null;
    if (typeof content !== 'string') return null;
    messages.push({ role, content });
  }
  return messages;
}

export async function POST(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  try {
    const body = await request.json();
    const provider = body.provider as Provider;

    if (!VALID_PROVIDERS.has(provider)) {
      return NextResponse.json({ error: 'provider must be codex or claude' }, { status: 400 });
    }

    if (!body.systemPrompt || typeof body.systemPrompt !== 'string') {
      return NextResponse.json({ error: 'systemPrompt is required' }, { status: 400 });
    }

    const messages = normalizeMessages(body.messages);
    if (!messages || messages.length === 0) {
      return NextResponse.json({ error: 'messages must be a non-empty array of {role, content}' }, { status: 400 });
    }

    const reasoningEffort = isReasoningEffort(body.reasoningEffort) ? body.reasoningEffort : undefined;

    const result = await runChat({
      provider,
      model: String(body.model || ''),
      systemPrompt: body.systemPrompt,
      messages,
      reasoningEffort,
    });

    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown chat error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
