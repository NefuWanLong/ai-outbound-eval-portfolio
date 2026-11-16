import { queryOne } from './db';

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

// ---------------------------------------------------------------------------
// 模型 API 配置：DB（jotl97ayswo1_model_settings）优先，环境变量兜底。
// 可在「模型配置」页（/models）维护 API 地址、API Key、自定义/隐藏模型。
// ---------------------------------------------------------------------------

export type CustomModel = { id: string; name?: string };

export type ModelApiSettings = {
  baseUrl: string;
  apiKey: string;
  customModels: CustomModel[];
  disabledModels: string[];
};

const SETTINGS_CACHE_TTL_MS = 30_000;
let settingsCache: { at: number; value: ModelApiSettings } | null = null;

function normalizeBaseUrl(configured: string) {
  const trimmed = (configured || '').trim().replace(/\/$/, '');
  if (!trimmed) return 'https://model.zhenguanyu.com/v1';
  return trimmed.endsWith('/v1') ? trimmed : `${trimmed}/v1`;
}

function parseCustomModels(value: unknown): CustomModel[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const id = String((item as { id?: unknown })?.id || '').trim();
      if (!id) return null;
      const name = String((item as { name?: unknown })?.name || '').trim();
      return name ? { id, name } : { id };
    })
    .filter((item): item is CustomModel => item !== null);
}

function parseDisabledModels(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item).trim()).filter(Boolean);
}

async function loadModelApiSettings(force = false): Promise<ModelApiSettings> {
  if (!force && settingsCache && Date.now() - settingsCache.at < SETTINGS_CACHE_TTL_MS) {
    return settingsCache.value;
  }
  // env 兜底
  let value: ModelApiSettings = {
    baseUrl: normalizeBaseUrl(process.env.MODEL_BASE_URL || ''),
    apiKey: (process.env.MODEL_API_KEY || '').trim(),
    customModels: [],
    disabledModels: [],
  };
  try {
    const row = await queryOne<Record<string, unknown>>(
      `select base_url, api_key, custom_models, disabled_models from jotl97ayswo1_model_settings where key = 'default'`
    );
    if (row) {
      const dbKey = String(row.api_key || '').trim();
      value = {
        // DB 为配置源；api_key 为空时回退 env（避免空 key 覆盖已有环境变量配置）
        baseUrl: row.base_url ? normalizeBaseUrl(String(row.base_url)) : value.baseUrl,
        apiKey: dbKey || value.apiKey,
        customModels: parseCustomModels(row.custom_models),
        disabledModels: parseDisabledModels(row.disabled_models),
      };
    }
  } catch {
    // 表不存在 / DB 不可用 → 沿用 env 兜底
  }
  settingsCache = { at: Date.now(), value };
  return value;
}

/** 模型配置保存后清掉缓存，让下次请求立即生效 */
export function resetModelGatewayCache() {
  settingsCache = null;
  modelsCache = null;
}

/** 当前生效的模型 API 配置（含明文 key，仅限 admin 接口内部使用，勿直接下发） */
export async function getModelApiSettings(force = false): Promise<ModelApiSettings> {
  return loadModelApiSettings(force);
}

async function requireApiConfig(): Promise<{ baseUrl: string; apiKey: string }> {
  const settings = await loadModelApiSettings();
  if (!settings.apiKey) {
    throw new Error('模型 API Key 未配置：请到「模型配置」页填写 API Key（或在环境变量 MODEL_API_KEY 中配置）');
  }
  return { baseUrl: settings.baseUrl, apiKey: settings.apiKey };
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
  const settings = await loadModelApiSettings(force);
  let gatewayModels: AvailableModel[] = [];
  let gatewayError: Error | null = null;

  if (!force && modelsCache && Date.now() - modelsCache.at < MODELS_CACHE_TTL_MS) {
    gatewayModels = modelsCache.models;
  } else {
    try {
      const { baseUrl, apiKey } = await requireApiConfig();
      const response = await fetchWithTimeout(`${baseUrl}/models`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}` },
      });

      if (!response.ok) {
        const errorText = await readError(response);
        throw new Error(`模型列表接口 ${response.status}: ${errorText.slice(0, 400)}`);
      }

      const payload = (await response.json()) as { data?: RawModel[] };
      gatewayModels = (Array.isArray(payload.data) ? payload.data : [])
        .filter((item): item is RawModel & { id: string } => Boolean(item?.id))
        .map((item) => ({
          id: String(item.id),
          name: displayModelName(String(item.id)),
          ownedBy: String(item.owned_by || ''),
          contextWindow: Number(item.context_window || item.max_input_tokens || 0) || null,
          maxOutputTokens: Number(item.max_output_tokens || 0) || null,
        }));
      modelsCache = { at: Date.now(), models: gatewayModels };
    } catch (error) {
      gatewayError = error instanceof Error ? error : new Error(String(error));
    }
  }

  // 自定义模型置顶合并（同 id 以自定义为准），隐藏模型过滤
  const disabled = new Set(settings.disabledModels);
  const custom: AvailableModel[] = settings.customModels.map((item) => ({
    id: item.id,
    name: item.name?.trim() || displayModelName(item.id),
    ownedBy: 'custom',
    contextWindow: null,
    maxOutputTokens: null,
  }));
  const merged = [
    ...custom,
    ...gatewayModels.filter((item) => !custom.some((c) => c.id === item.id)),
  ]
    .filter((item) => !disabled.has(item.id))
    .sort((a, b) => a.id.localeCompare(b.id));

  if (merged.length === 0 && gatewayError) throw gatewayError;
  return merged;
}

// ---------------------------------------------------------------------------
// 调用：所有模型统一走 OpenAI 兼容的 /chat/completions
// ---------------------------------------------------------------------------

async function callChatCompletions(model: string, messages: ChatMessage[], systemPrompt: string | null | undefined, reasoningEffort?: ReasoningEffort) {
  // 空 systemPrompt = zero-shot：不带 system 消息
  const system = String(systemPrompt || '').trim();
  const { baseUrl, apiKey } = await requireApiConfig();
  const response = await fetchWithTimeout(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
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
  const { baseUrl, apiKey } = await requireApiConfig();
  const response = await fetchWithTimeout(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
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
