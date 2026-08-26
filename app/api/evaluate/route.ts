import { NextResponse } from 'next/server';
import { isReasoningEffort, parseCaseLabel, runEvaluation, type Provider } from '@/lib/model-gateway';
import { guardAdmin } from '@/lib/current-user';

const VALID_PROVIDERS = new Set<Provider>(['codex', 'claude']);
const VALID_LABELS = new Set(['goodcase', 'badcase']);

function normalizeExpectedLabel(value: unknown) {
  const label = parseCaseLabel(String(value ?? ''));
  return label === 'unknown' ? null : label;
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

    if (!body.caseJson || typeof body.caseJson !== 'object') {
      return NextResponse.json({ error: 'caseJson object is required' }, { status: 400 });
    }

    const expectedLabel = normalizeExpectedLabel(body.expectedLabel);
    if (body.expectedLabel && !expectedLabel) {
      return NextResponse.json({ error: 'expectedLabel must be goodcase or badcase' }, { status: 400 });
    }

    const reasoningEffort = isReasoningEffort(body.reasoningEffort) ? body.reasoningEffort : undefined;

    const result = await runEvaluation({
      provider,
      model: String(body.model || ''),
      systemPrompt: body.systemPrompt,
      caseJson: body.caseJson,
      reasoningEffort,
    });

    return NextResponse.json({
      ...result,
      expectedLabel,
      matched: expectedLabel && VALID_LABELS.has(result.predictedLabel) ? result.predictedLabel === expectedLabel : null,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown evaluation error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
