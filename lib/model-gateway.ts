export type Provider = 'codex' | 'claude';
export type CaseLabel = 'goodcase' | 'badcase' | 'unknown';

export interface EvaluateRequest {
  provider: Provider;
  model: string;
  systemPrompt: string;
  caseJson: unknown;
}

export interface EvaluateResponse {
  provider: Provider;
  model: string;
  rawModelOutput: string;
  predictedLabel: CaseLabel;
  latencyMs: number;
}

const DEFAULT_MODELS: Record<Provider, string> = {
  codex: 'gpt-5',
  claude: 'claude-sonnet-4-6',
};

export function parseCaseLabel(output: string): CaseLabel {
  const normalized = output
    .toLowerCase()
    .replace(/[\s_-]+/g, '')
    .replace(/[。．.，,;；:：!！?？]/g, '');

  const hasGood = normalized.includes('goodcase');
  const hasBad = normalized.includes('badcase');

  if (hasGood && !hasBad) return 'goodcase';
  if (hasBad && !hasGood) return 'badcase';
  return 'unknown';
}

function getApiKey() {
  const key = process.env.MODEL_API_KEY;
  if (!key) {
    throw new Error('MODEL_API_KEY is not configured. 请在 Rush 环境变量面板中配置 MODEL_API_KEY=sk-mg-xxx');
  }
  return key;
}

function getOpenAIBaseUrl() {
  return process.env.MODEL_BASE_URL || 'https://model.zhenguanyu.com/v1';
}

export async function runEvaluation(input: EvaluateRequest): Promise<EvaluateResponse> {
  const startedAt = Date.now();
  const model = input.model?.trim() || DEFAULT_MODELS[input.provider];
  const casePayload = JSON.stringify(input.caseJson, null, 2);

  const response = await fetch(`${getOpenAIBaseUrl().replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getApiKey()}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: input.systemPrompt },
        { role: 'user', content: casePayload },
      ],
      temperature: 0,
      max_tokens: 64,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Model API ${response.status}: ${errorText.slice(0, 800)}`);
  }

  const data = await response.json();
  const rawModelOutput = String(data?.choices?.[0]?.message?.content ?? '').trim();

  return {
    provider: input.provider,
    model,
    rawModelOutput,
    predictedLabel: parseCaseLabel(rawModelOutput),
    latencyMs: Date.now() - startedAt,
  };
}
