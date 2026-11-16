export type CaseLabel = 'goodcase' | 'badcase' | 'unknown';
export type ReasoningEffort = 'minimal' | 'low' | 'medium' | 'high';

// 对话消息角色（兼容 YAML 数据集的 messages 结构）
export type ChatRole = 'user' | 'assistant' | 'system';

export interface ChatMessage {
  role: ChatRole;
  content: string;
}

export const REASONING_EFFORTS: ReasoningEffort[] = ['minimal', 'low', 'medium', 'high'];
export const DEFAULT_REASONING_EFFORT: ReasoningEffort = 'medium';

export function isReasoningEffort(value: unknown): value is ReasoningEffort {
  return value === 'minimal' || value === 'low' || value === 'medium' || value === 'high';
}

// 开启推理后，思考 token 会占用输出预算，64 太小会导致最终答案被吃光 → 空输出 → parse_failed。
// 最终答案只是 goodcase/badcase，很短，但需要给思考留足空间。
const OUTPUT_TOKEN_BUDGET: Record<ReasoningEffort, number> = {
  minimal: 1024,
  low: 2048,
  medium: 4096,
  high: 8192,
};

// 未开启推理（未选择思考程度）时：当前模型即使不传 reasoning_effort 也会先产出
// reasoning_content，预算太小会把 content 吃空（表现为空输出 / 解析失败），
// 因此这里也保留足够预算。
const BASE_OUTPUT_TOKENS = 2048;

function outputTokenBudget(effort?: ReasoningEffort) {
  return effort ? OUTPUT_TOKEN_BUDGET[effort] : BASE_OUTPUT_TOKENS;
}

export interface EvaluateRequest {
  model: string;
  /** 为空 = zero-shot（不带 system 消息） */
  systemPrompt?: string | null;
  messages: ChatMessage[];
  reasoningEffort?: ReasoningEffort;
}

export interface EvaluateResponse {
  model: string;
  rawModelOutput: string;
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

// ---------------------------------------------------------------------------
// 可用模型列表：调用模型平台 /models，服务端带 key，短内存缓存。
// ---------------------------------------------------------------------------

export type AvailableModel = {
  id: string;
  name: string;
  ownedBy: string;
  contextWindow: number | null;
  maxOutputTokens: number | null;
};

const MODELS_CACHE_TTL_MS = 60_000;
let modelsCache: { at: number; models: AvailableModel[] } | null = null;

type RawModel = {
  id?: string;
  owned_by?: string;
  context_window?: number;
  max_input_tokens?: number;
  max_output_tokens?: number;
};

// 常见厂商缩写，用于把模型 ID 变成更好读的展示名
const BRAND_NAMES: Record<string, string> = {
  glm: 'GLM',
  qwen: 'Qwen',
  deepseek: 'DeepSeek',
  doubao: 'Doubao',
  kimi: 'Kimi',
  llama: 'Llama',
  gpt: 'GPT',
  claude: 'Claude',
};

/** model-glm-5.3 → GLM-5.3；model-qwen3.8-flash → Qwen3.8-Flash；model-deepseek-v4.1-flash → DeepSeek-V4.1-Flash */
export function displayModelName(id: string): string {
  return id
    .replace(/^model-/i, '')
    .split('-')
    .map((part) => {
      const key = part.toLowerCase();
      const hit = Object.keys(BRAND_NAMES).find((brand) => key === brand || key.startsWith(brand));
      if (hit) return BRAND_NAMES[hit] + part.slice(hit.length);
      return /^[a-z]/i.test(part) ? part.charAt(0).toUpperCase() + part.slice(1) : part;
    })
    .join('-');
}

export async function listAvailableModels(force = false): Promise<AvailableModel[]> {
  if (!force && modelsCache && Date.now() - modelsCache.at < MODELS_CACHE_TTL_MS) {
    return modelsCache.models;
  }

  const response = await fetchWithTimeout(`${getOpenAIBaseUrl()}/models`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${getApiKey()}` },
  });

  if (!response.ok) {
    const errorText = await readError(response);
    throw new Error(`模型列表接口 ${response.status}: ${errorText.slice(0, 400)}`);
  }

  const payload = (await response.json()) as { data?: RawModel[] };
  const models: AvailableModel[] = (Array.isArray(payload.data) ? payload.data : [])
    .filter((item): item is RawModel & { id: string } => Boolean(item?.id))
    .map((item) => ({
      id: String(item.id),
      name: displayModelName(String(item.id)),
      ownedBy: String(item.owned_by || ''),
      contextWindow: Number(item.context_window || item.max_input_tokens || 0) || null,
      maxOutputTokens: Number(item.max_output_tokens || 0) || null,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  modelsCache = { at: Date.now(), models };
  return models;
}

// ---------------------------------------------------------------------------
// 调用：所有模型统一走 OpenAI 兼容的 /chat/completions
// ---------------------------------------------------------------------------

async function callChatCompletions(model: string, messages: ChatMessage[], systemPrompt: string | null | undefined, reasoningEffort?: ReasoningEffort) {
  // 空 systemPrompt = zero-shot：不带 system 消息
  const system = String(systemPrompt || '').trim();
  const response = await fetchWithTimeout(`${getOpenAIBaseUrl()}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getApiKey()}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        ...(system ? [{ role: 'system', content: system }] : []),
        ...messages.map((m) => ({ role: m.role, content: m.content })),
      ],
      temperature: 0,
      max_tokens: outputTokenBudget(reasoningEffort),
      ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
    }),
  });

  if (!response.ok) {
    const errorText = await readError(response);
    throw new Error(`Model API ${response.status}: ${errorText.slice(0, 800)}`);
  }

  const data = await response.json();
  return String(data?.choices?.[0]?.message?.content ?? '').trim();
}

export interface ChatRequest {
  model: string;
  /** 为空 = zero-shot（不带 system 消息） */
  systemPrompt?: string | null;
  messages: ChatMessage[];
  reasoningEffort?: ReasoningEffort;
}

export interface ChatResponse {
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
  // 空 systemPrompt = zero-shot：不带 system 消息
  const system = String(input.systemPrompt || '').trim();
  const response = await fetchWithTimeout(`${getOpenAIBaseUrl()}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getApiKey()}`,
    },
    body: JSON.stringify({
      model,
      messages: [
        ...(system ? [{ role: 'system', content: system }] : []),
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

export async function runChat(input: ChatRequest): Promise<ChatResponse> {
  const startedAt = Date.now();
  const model = resolveModel(input.model);
  const reply = await chatViaCompletions(input, model);

  return {
    model,
    reply,
    latencyMs: Date.now() - startedAt,
  };
}

export async function runEvaluation(input: EvaluateRequest): Promise<EvaluateResponse> {
  const startedAt = Date.now();
  const model = resolveModel(input.model);
  const rawModelOutput = await callChatCompletions(model, input.messages, input.systemPrompt, input.reasoningEffort);

  return {
    model,
    rawModelOutput,
    latencyMs: Date.now() - startedAt,
  };
}
