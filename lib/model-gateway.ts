export type Provider = 'codex' | 'claude';
export type CaseLabel = 'goodcase' | 'badcase' | 'unknown';
export type ReasoningEffort = 'minimal' | 'low' | 'medium' | 'high';

export const REASONING_EFFORTS: ReasoningEffort[] = ['minimal', 'low', 'medium', 'high'];
export const DEFAULT_REASONING_EFFORT: ReasoningEffort = 'medium';

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return value === 'minimal' || value === 'low' || value === 'medium' || value === 'high';
}

// 开启推理后，思考 token 会占用输出预算，64 太小会导致最终答案被吃光 → 空输出 → parse_failed。
// 最终答案只是 goodcase/badcase，很短，但需要给思考留足空间。
const OUTPUT_TOKEN_BUDGET: Record<ReasoningEffort, number> = {
  minimal: 512,
  low: 2048,
  medium: 4096,
  high: 8192,
};

// 未开启推理（未选择思考程度）时保持精简预算。
const BASE_OUTPUT_TOKENS = 64;

function outputTokenBudget(effort?: ReasoningEffort) {
  return effort ? OUTPUT_TOKEN_BUDGET[effort] : BASE_OUTPUT_TOKENS;
}

export interface EvaluateRequest {
  provider: Provider;
  model: string;
  systemPrompt: string;
  caseJson: unknown;
  reasoningEffort?: ReasoningEffort;
}

export interface EvaluateResponse {
  provider: Provider;
  model: string;
  rawModelOutput: string;
  predictedLabel: CaseLabel;
  latencyMs: number;
}

// 不再内置默认模型：模型必须由调用方（页面选择 / 接口参数）显式指定。
function resolveModel(model: string | undefined) {
  const trimmed = (model || '').trim();
  if (!trimmed) {
    throw new Error('未指定模型：请先在页面中选择模型后再运行');
  }
  return trimmed;
}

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
      max_tokens: outputTokenBudget(input.reasoningEffort),
      ...(input.reasoningEffort ? { reasoning_effort: input.reasoningEffort } : {}),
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
  const body: Record<string, unknown> = {
    model,
    instructions: input.systemPrompt,
    input: casePayload,
    max_output_tokens: outputTokenBudget(input.reasoningEffort),
  };
  if (input.reasoningEffort) {
    body.reasoning = { effort: input.reasoningEffort };
  }

  const response = await fetchWithTimeout(`${getOpenAIBaseUrl()}/responses`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getApiKey()}`,
    },
    body: JSON.stringify(body),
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

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatRequest {
  provider: Provider;
  model: string;
  systemPrompt: string;
  messages: ChatMessage[];
  reasoningEffort?: ReasoningEffort;
}

export interface ChatResponse {
  provider: Provider;
  model: string;
  reply: string;
  latencyMs: number;
}

// 追问对话的输出预算：回答可能较长，给足空间。
const CHAT_OUTPUT_TOKENS: Record<ReasoningEffort, number> = {
  minimal: 1024,
  low: 2048,
  medium: 4096,
  high: 8192,
};

function chatOutputBudget(effort?: ReasoningEffort) {
  return effort ? CHAT_OUTPUT_TOKENS[effort] : 2048;
}

async function chatViaCompletions(input: ChatRequest, model: string) {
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
        ...input.messages.map((m) => ({ role: m.role, content: m.content })),
      ],
      temperature: 0,
      max_tokens: chatOutputBudget(input.reasoningEffort),
      ...(input.reasoningEffort ? { reasoning_effort: input.reasoningEffort } : {}),
    }),
  });

  if (!response.ok) {
    const errorText = await readError(response);
    throw new Error(`Model API ${response.status}: ${errorText.slice(0, 800)}`);
  }

  const data = await response.json();
  return String(data?.choices?.[0]?.message?.content ?? '').trim();
}

async function chatViaResponses(input: ChatRequest, model: string) {
  const body: Record<string, unknown> = {
    model,
    instructions: input.systemPrompt,
    input: input.messages.map((m) => ({ role: m.role, content: m.content })),
    max_output_tokens: chatOutputBudget(input.reasoningEffort),
  };
  if (input.reasoningEffort) {
    body.reasoning = { effort: input.reasoningEffort };
  }

  const response = await fetchWithTimeout(`${getOpenAIBaseUrl()}/responses`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getApiKey()}`,
    },
    body: JSON.stringify(body),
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

export async function runChat(input: ChatRequest): Promise<ChatResponse> {
  const startedAt = Date.now();
  const model = resolveModel(input.model);

  const reply = input.provider === 'codex'
    ? await chatViaResponses(input, model)
    : await chatViaCompletions(input, model);

  return {
    provider: input.provider,
    model,
    reply,
    latencyMs: Date.now() - startedAt,
  };
}

export async function runEvaluation(input: EvaluateRequest): Promise<EvaluateResponse> {
  const startedAt = Date.now();
  const model = resolveModel(input.model);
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
