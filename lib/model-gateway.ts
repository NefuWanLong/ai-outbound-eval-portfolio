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
  codex: 'openai-gpt-5.6-luna',
  claude: 'anthropic-claude-opus-5',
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
  const configured = process.env.MODEL_BASE_URL || 'https://model.zhenguanyu.com/v1';
  const trimmed = configured.replace(/\/$/, '');
  return trimmed.endsWith('/v1') ? trimmed : `${trimmed}/v1`;
}

const REQUEST_TIMEOUT_MS = Number(process.env.MODEL_REQUEST_TIMEOUT_MS) || 120_000;

async function fetchWithTimeout(url: string, init: RequestInit) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`Model API 请求超时（超过 ${Math.round(REQUEST_TIMEOUT_MS / 1000)}s 无响应）`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function readError(response: Response) {
  const text = await response.text();
  try {
    const json = JSON.parse(text) as { error?: { message?: string } | string; message?: string };
    if (typeof json.error === 'string') return json.error;
    return json.error?.message || json.message || text;
  } catch {
    return text;
  }
}

async function callChatCompletions(input: EvaluateRequest, model: string, casePayload: string) {
  const response = await fetchWithTimeout(`${getOpenAIBaseUrl()}/chat/completions`, {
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
    const errorText = await readError(response);
    throw new Error(`Model API ${response.status}: ${errorText.slice(0, 800)}`);
  }

  const data = await response.json();
  return String(data?.choices?.[0]?.message?.content ?? '').trim();
}

async function callResponses(input: EvaluateRequest, model: string, casePayload: string) {
  const response = await fetchWithTimeout(`${getOpenAIBaseUrl()}/responses`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getApiKey()}`,
    },
    body: JSON.stringify({
      model,
      instructions: input.systemPrompt,
      input: casePayload,
      max_output_tokens: 64,
    }),
  });

  if (!response.ok) {
    const errorText = await readError(response);
    throw new Error(`Model API ${response.status}: ${errorText.slice(0, 800)}`);
  }

  const data = await response.json();
  const outputText = String(data?.output_text ?? '').trim();
  if (outputText) return outputText;

  const textParts = Array.isArray(data?.output)
    ? data.output.flatMap((item: { content?: Array<{ text?: string; type?: string }> }) =>
        Array.isArray(item?.content) ? item.content.map((part) => part.text || '').filter(Boolean) : []
      )
    : [];
  return textParts.join('').trim();
}

export async function runEvaluation(input: EvaluateRequest): Promise<EvaluateResponse> {
  const startedAt = Date.now();
  const model = input.model?.trim() || DEFAULT_MODELS[input.provider];
  const casePayload = JSON.stringify(input.caseJson, null, 2);

  // Codex / reasoning models优先使用 Responses API；Claude 等普通模型走 Chat Completions。
  const rawModelOutput = input.provider === 'codex'
    ? await callResponses(input, model, casePayload)
    : await callChatCompletions(input, model, casePayload);

  return {
    provider: input.provider,
    model,
    rawModelOutput,
    predictedLabel: parseCaseLabel(rawModelOutput),
    latencyMs: Date.now() - startedAt,
  };
}
