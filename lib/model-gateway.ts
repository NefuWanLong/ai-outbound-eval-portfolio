import { queryOne } from './db';
import { generationAttempt, type GenerationObserver, type GenerationBody } from './generation-snapshot';
import { acquireModelRequestSlot, resolveLimiterBucket } from './model-rate-limiter';
import {
  endpointsFromRow,
  normalizeBaseUrl,
  projectEndpointsToLegacyColumns,
  type LegacyCustomModel,
  type ModelApiEndpoint,
} from './model-endpoints';

// 接入点相关符号从 model-gateway 转发，既有调用方 `from '@/lib/model-gateway'` 无需改动。
export {
  normalizeBaseUrl,
  endpointNameFromUrl,
  DEFAULT_ENDPOINT_ID,
  type EndpointModel,
  type RateLimitTier,
  type ModelApiEndpoint,
} from './model-endpoints';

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
//
// 实测：GLM / DeepSeek 等推理型模型在 2048 预算下经常「思考用完、content 为空」，
// 表现为 run 里一批 parse_failed（评审输出为空）。提到 4096 给思考留足空间；
// 最终答案本身很短（只输出判定码），多出的预算基本被思考消耗，不会显著增加成本。
const BASE_OUTPUT_TOKENS = 4096;

function outputTokenBudget(effort?: ReasoningEffort) {
  return effort ? OUTPUT_TOKEN_BUDGET[effort] : BASE_OUTPUT_TOKENS;
}

export interface EvaluateRequest {
  model: string;
  /** 为空 = zero-shot（不带 system 消息） */
  systemPrompt?: string | null;
  messages: ChatMessage[];
  reasoningEffort?: ReasoningEffort;
  /** 排队等限流名额时用于中止（如用户点了「停止运行」） */
  shouldAbort?: () => boolean;
  onGenerationAttempt?: GenerationObserver;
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
// 可在「模型配置」页（/models）维护「API 接入点」列表（地址 + Key + 手动模型）、隐藏模型、分类。
//
// 接入点的两种来源（互斥，按 api_endpoints 是否为空判定）：
//   * api_endpoints 非空 → 它是唯一真源。
//   * api_endpoints 为空（尚未保存过 / env-only）→ 由旧列 base_url + api_key + custom_models
//     在读取时惰性投影成接入点列表。旧列不搬数据，代码回滚后仍可读。
//
// 接入点的类型 / 解析 / 投影 / 合并等纯函数在 lib/model-endpoints.ts（写入层也用它）。
// ---------------------------------------------------------------------------

/**
 * @deprecated 旧结构的「自定义模型」。保留只为兼容既有调用方（API 响应 / 测试脚本），
 * 新代码请使用 ModelApiEndpoint。baseUrl/apiKey 已迁移到接入点上。
 */
export type CustomModel = LegacyCustomModel;

/**
 * 模型分类（两步评测）：
 * - generator：仅第一步「生成模型」可用（跑 Case 产出回答）
 * - eval：仅第二步「测试模型」可用（评审生成输出）
 * - scenario：仅场景评测使用，不参与旧两步评测角色
 * - both：两者皆可（缺省值，向后兼容）
 */
export type ModelCategory = 'generator' | 'eval' | 'scenario' | 'both';
export const MODEL_CATEGORIES: ModelCategory[] = ['generator', 'eval', 'scenario', 'both'];
export const DEFAULT_MODEL_CATEGORY: ModelCategory = 'both';

export function isModelCategory(value: unknown): value is ModelCategory {
  return value === 'generator' || value === 'eval' || value === 'scenario' || value === 'both';
}

/** 某角色（generator/eval）是否可见该分类的模型 */
export function categoryAllows(category: ModelCategory, role: 'generator' | 'eval'): boolean {
  return category === 'both' || category === role;
}

export type ModelApiSettings = {
  /** API 接入点列表（已解析，至少含一个默认接入点） */
  endpoints: ModelApiEndpoint[];
  /**
   * 兼容视图：默认接入点的地址 / Key，以及非默认接入点手动模型扁平投影出的旧结构。
   * 仅供既有调用方读取；写入请走 apiEndpoints / customModels 参数（写入层负责映射）。
   */
  baseUrl: string;
  apiKey: string;
  customModels: CustomModel[];
  disabledModels: string[];
  /** 模型 ID → 分类；缺省 both */
  modelCategories: Record<string, ModelCategory>;
  /** 模型 ID → 自定义展示名（主要是自动发现模型；手动模型同名也生效）。缺省按 ID 推断 */
  modelDisplayNames: Record<string, string>;
  /** 已移除的自动发现模型 ID 集合：合并列表时跳过（手动清单不受影响） */
  discoveredModelsRemoved: Set<string>;
};

const SETTINGS_CACHE_TTL_MS = 30_000;
let settingsCache: { at: number; value: ModelApiSettings } | null = null;

function parseDisabledModels(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item).trim()).filter(Boolean);
}

function parseModelCategories(value: unknown): Record<string, ModelCategory> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, ModelCategory> = {};
  for (const [id, category] of Object.entries(value as Record<string, unknown>)) {
    const key = String(id).trim();
    if (key && isModelCategory(category)) result[key] = category;
  }
  return result;
}

function parseModelDisplayNames(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const result: Record<string, string> = {};
  for (const [id, name] of Object.entries(value as Record<string, unknown>)) {
    const key = String(id).trim();
    const display = String(name ?? '').trim();
    if (key && display) result[key] = display;
  }
  return result;
}

/** 已移除的自动发现模型排除清单：值为真的 key 视为已移除 */
function parseDiscoveredModelsRemoved(value: unknown): Set<string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return new Set();
  const result = new Set<string>();
  for (const [id, removed] of Object.entries(value as Record<string, unknown>)) {
    const key = String(id).trim();
    if (key && removed === true) result.add(key);
  }
  return result;
}

/** 把 DB 行解析成生效配置：接入点列表见 endpointsFromRow（api_endpoints 非空取它，否则旧列投影） */
export function settingsFromRow(row: Record<string, unknown> | null | undefined): ModelApiSettings {
  const endpoints = endpointsFromRow(row);
  const legacy = projectEndpointsToLegacyColumns(endpoints);
  return {
    endpoints,
    baseUrl: legacy.baseUrl,
    apiKey: legacy.apiKey,
    customModels: legacy.customModels,
    disabledModels: parseDisabledModels(row?.disabled_models),
    modelCategories: parseModelCategories(row?.model_categories),
    modelDisplayNames: parseModelDisplayNames(row?.model_display_names),
    discoveredModelsRemoved: parseDiscoveredModelsRemoved(row?.discovered_models_removed),
  };
}

async function loadModelApiSettings(force = false): Promise<ModelApiSettings> {
  if (!force && settingsCache && Date.now() - settingsCache.at < SETTINGS_CACHE_TTL_MS) {
    return settingsCache.value;
  }
  let value: ModelApiSettings;
  try {
    const row = await queryOne<Record<string, unknown>>(
      `select base_url, api_key, custom_models, disabled_models, model_categories, model_display_names, discovered_models_removed, api_endpoints
         from jotl97ayswo1_model_settings where key = 'default'`
    );
    value = settingsFromRow(row);
  } catch {
    // 表不存在 / 旧库没有 api_endpoints 列 / DB 不可用 → 沿用 env 兜底
    value = settingsFromRow(null);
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

export type ResolvedModelRoute = {
  endpoint: ModelApiEndpoint;
  baseUrl: string;
  apiKey: string;
  /** 该模型是如何归属到这个接入点的（诊断 / 提示文案用） */
  match: 'manual' | 'prefix' | 'default';
};

/**
 * 接入点路径前缀：https://host/api/svc/v1 → api/svc/
 * 用于把「模型 ID 自带网关前缀」的模型归属到对应接入点（网关 /models 常这样返回模型 ID）。
 */
export function endpointPathPrefix(baseUrl: string): string {
  try {
    const { pathname } = new URL(baseUrl);
    const segments = pathname.split('/').filter(Boolean);
    // 末尾的版本段（v1/v2…）不参与前缀
    if (segments.length > 0 && /^v\d+$/i.test(segments[segments.length - 1])) segments.pop();
    return segments.length > 0 ? `${segments.join('/')}/` : '';
  } catch {
    return '';
  }
}

/**
 * 按模型解析归属的接入点（纯函数，便于单测）：
 *   1. 某接入点手动清单里显式列出了该模型 → 它（多个接入点都列出时取默认接入点优先，其次第一个）
 *   2. 模型 ID 以某接入点的路径前缀开头 → 它（取最长前缀，最具体的优先）
 *   3. 以上都不命中 → 默认接入点兜底
 */
export function pickEndpointForModel(endpoints: ModelApiEndpoint[], model: string): ResolvedModelRoute {
  const fallback = endpoints.find((ep) => ep.isDefault) ?? endpoints[0];
  const manualHits = endpoints.filter((ep) => ep.models.some((item) => item.id === model));
  const prefixHits = endpoints
    .map((ep) => ({ ep, prefix: endpointPathPrefix(ep.baseUrl) }))
    .filter((item) => item.prefix && model.startsWith(item.prefix))
    .sort((a, b) => b.prefix.length - a.prefix.length);

  const endpoint = manualHits.find((ep) => ep.isDefault) ?? manualHits[0] ?? prefixHits[0]?.ep ?? fallback;
  const match: ResolvedModelRoute['match'] = manualHits.includes(endpoint)
    ? 'manual'
    : prefixHits.some((item) => item.ep === endpoint)
      ? 'prefix'
      : 'default';

  return { endpoint, baseUrl: endpoint.baseUrl, apiKey: endpoint.apiKey, match };
}

export async function resolveEndpointForModel(model: string): Promise<ResolvedModelRoute> {
  const settings = await loadModelApiSettings();
  return pickEndpointForModel(settings.endpoints, model);
}

/**
 * 按模型解析调用配置。默认接入点没有 Key 时用 env 的 Key 兜底
 * （env-only 部署 / 旧库从未保存过 Key 的场景）。
 * Key 允许为空：内部网关（如 nlp-llm-*-vision-server）仅凭地址即可调用，
 * 空 Key 的请求不带 Authorization 头（见 requestCompletion）。
 */
async function resolveApiConfigForModel(model: string): Promise<{ baseUrl: string; apiKey: string; dedicated: boolean; endpoint: ModelApiEndpoint }> {
  const settings = await loadModelApiSettings();
  const { endpoint } = pickEndpointForModel(settings.endpoints, model);
  const apiKey = effectiveEndpointApiKey(endpoint);
  return { baseUrl: endpoint.baseUrl, apiKey, dedicated: endpoint.rateLimitTier === 'dedicated', endpoint };
}

const REQUEST_TIMEOUT_MS = Number(process.env.MODEL_REQUEST_TIMEOUT_MS) || 120_000;

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(`Model API 请求超时（超过 ${Math.round(timeoutMs / 1000)}s 无响应）`);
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

/**
 * 模型网关调用失败。带上 HTTP 状态码与 Retry-After，供重试层判断
 * 「能不能重试」以及「该等多久再试」——429 限流时盲目立刻重试只会继续撞墙。
 */
export class ModelApiError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | null;

  constructor(message: string, status: number, retryAfterMs: number | null = null) {
    super(message);
    this.name = 'ModelApiError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/**
 * 在限流队列里等待时被中止（用户点了「停止运行」）。
 * 不是模型错误，不应计入 API 失败，也不该重试。
 */
export class RunCancelledDuringQueueError extends Error {
  constructor() {
    super('运行已停止：请求在限流队列中取消');
    this.name = 'RunCancelledDuringQueueError';
  }
}

/** 解析 Retry-After（秒数或 HTTP 日期两种格式）为毫秒 */
function parseRetryAfterMs(response: Response): number | null {
  const header = response.headers.get('retry-after');
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1000));
  const date = Date.parse(header);
  if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  return null;
}

/**
 * 是否值得重试：
 * - 429（限流）、5xx（网关/上游抖动）→ 可重试
 * - 其他 4xx（400 参数错误 / 401 鉴权 / 403 / 404）→ 请求本身有问题，重试无意义
 * - 超时 / 网络错误 → 可重试
 */
export function isRetryableModelError(error: unknown): boolean {
  // 限流队列里被用户主动停止：不是错误，不能重试
  if (error instanceof RunCancelledDuringQueueError) return false;
  if (error instanceof ModelApiError) {
    return error.status === 429 || error.status >= 500;
  }
  if (error instanceof Error) {
    return /请求超时|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|fetch failed|network|socket hang up/i.test(error.message);
  }
  return false;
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
  /** 是否处于隐藏状态（仅 includeDisabled=true 的调用会带 true，用于「恢复隐藏」） */
  disabled?: boolean;
  /** 模型分类：generator（仅生成）/ eval（仅测试）/ both（缺省） */
  category: ModelCategory;
  /** 归属的 API 接入点（调用时按它路由） */
  endpointId: string;
  /** manual = 接入点手动清单里列出；discovered = 该接入点 GET /models 自动发现 */
  source: 'manual' | 'discovered';
};

/**
 * 各接入点拉取模型列表时的错误（接入点 id → 错误信息）。
 * 单个接入点失败不影响其它接入点；全部为空时由 listAvailableModels 抛出聚合信息。
 */
export type EndpointModelsError = { endpointId: string; endpointName: string; error: string };

const MODELS_CACHE_TTL_MS = 60_000;
/** 按接入点缓存的自动发现结果；接入点配置变化时整体清空 */
let modelsCache: { at: number; byEndpoint: Map<string, { models: AvailableModel[]; error: EndpointModelsError | null }> } | null =
  null;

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

/** 接入点实际调用用的 Key：默认接入点没有 Key 时回退 env（env-only 部署 / 旧库从未保存过 Key） */
function effectiveEndpointApiKey(endpoint: ModelApiEndpoint): string {
  return endpoint.apiKey || (endpoint.isDefault ? (process.env.MODEL_API_KEY || '').trim() : '');
}

/** 从一个接入点 GET /models 拉取模型（OpenAI 兼容返回 { data: [...] }；Key 为空的内部网关允许匿名发现） */
async function fetchDiscoveredModels(endpoint: ModelApiEndpoint): Promise<AvailableModel[]> {
  const apiKey = effectiveEndpointApiKey(endpoint);
  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  const response = await fetchWithTimeout(`${endpoint.baseUrl}/models`, { method: 'GET', headers });
  if (!response.ok) {
    const errorText = await readError(response);
    throw new Error(`模型列表接口 ${response.status}: ${errorText.slice(0, 400)}`);
  }
  const payload = (await response.json()) as { data?: RawModel[] };
  return (Array.isArray(payload.data) ? payload.data : [])
    .filter((item): item is RawModel & { id: string } => Boolean(item?.id))
    .map((item) => ({
      id: String(item.id),
      name: displayModelName(String(item.id)),
      ownedBy: String(item.owned_by || ''),
      contextWindow: Number(item.context_window || item.max_input_tokens || 0) || null,
      maxOutputTokens: Number(item.max_output_tokens || 0) || null,
      category: DEFAULT_MODEL_CATEGORY,
      endpointId: endpoint.id,
      source: 'discovered' as const,
    }));
}

export async function listAvailableModels(force = false, includeDisabled = false): Promise<AvailableModel[]> {
  const settings = await loadModelApiSettings(force);
  const disabled = new Set(settings.disabledModels);
  const categories = settings.modelCategories;
  // 管理员自定义展示名（主要给自动发现模型用；手动模型同名也生效）
  const displayNames = settings.modelDisplayNames;
  // 已移除的自动发现模型：发现路径直接跳过（网关还会返回它们，但不再展示/可用）；
  // 手动清单里的同名模型不受影响——管理员显式添加视为恢复使用
  const removedDiscovered = settings.discoveredModelsRemoved;

  const fresh = !force && modelsCache && Date.now() - modelsCache.at < MODELS_CACHE_TTL_MS;
  const byEndpoint = new Map<string, { models: AvailableModel[]; error: EndpointModelsError | null }>();
  const errors: EndpointModelsError[] = [];

  // 各接入点并行拉取；单个失败只记录，不拖垮其它接入点
  await Promise.all(
    settings.endpoints.map(async (endpoint) => {
      if (fresh) {
        byEndpoint.set(endpoint.id, modelsCache!.byEndpoint.get(endpoint.id) ?? { models: [], error: null });
        return;
      }
      try {
        byEndpoint.set(endpoint.id, { models: await fetchDiscoveredModels(endpoint), error: null });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const entry = { endpointId: endpoint.id, endpointName: endpoint.name, error: message };
        byEndpoint.set(endpoint.id, { models: [], error: entry });
      }
    })
  );

  if (!fresh) {
    modelsCache = { at: Date.now(), byEndpoint };
  }
  for (const entry of Array.from(byEndpoint.values())) if (entry.error) errors.push(entry.error);

  // 手动清单与自动发现取并集（手动置顶、同 id 以手动为准）：
  // 手动加了模型不会让网关上其它模型消失；没有 /models 的网关则只剩手动清单。
  const mergedMap = new Map<string, AvailableModel>();
  for (const endpoint of settings.endpoints) {
    for (const item of endpoint.models) {
      mergedMap.set(item.id, {
        id: item.id,
        name: displayNames[item.id]?.trim() || item.name?.trim() || displayModelName(item.id),
        ownedBy: 'manual',
        contextWindow: null,
        maxOutputTokens: null,
        category: categories[item.id] || DEFAULT_MODEL_CATEGORY,
        endpointId: endpoint.id,
        source: 'manual',
      });
    }
  }
  for (const endpoint of settings.endpoints) {
    for (const item of byEndpoint.get(endpoint.id)?.models ?? []) {
      if (!mergedMap.has(item.id) && !removedDiscovered.has(item.id)) {
        mergedMap.set(item.id, { ...item, name: displayNames[item.id]?.trim() || item.name });
      }
    }
  }

  const merged = Array.from(mergedMap.values())
    .filter((item) => includeDisabled || !disabled.has(item.id))
    .map((item) => ({
      ...item,
      name: displayNames[item.id]?.trim() || item.name,
      category: categories[item.id] || DEFAULT_MODEL_CATEGORY,
      ...(includeDisabled ? { disabled: disabled.has(item.id) } : {}),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

  if (merged.length === 0 && errors.length > 0) {
    // 非 OpenAI 网关往往没有 GET /models：引导到接入点手动添加模型，而不是只丢一句 404
    const detail = errors.map((item) => `「${item.endpointName}」${item.error}`).join('；');
    if (errors.some((item) => /模型列表接口 (404|405|501)\b/.test(item.error))) {
      throw new Error(`${detail}。该网关可能不支持 /models 模型列表接口，请到「模型配置」页在该接入点下手动添加模型后使用。`);
    }
    throw new Error(detail);
  }
  return merged;
}

/** 最近一次模型列表拉取中各接入点的错误（供配置页展示，不含 Key） */
export async function listEndpointModelErrors(): Promise<EndpointModelsError[]> {
  await loadModelApiSettings();
  if (!modelsCache) return [];
  return Array.from(modelsCache.byEndpoint.values()).flatMap((item) => (item.error ? [item.error] : []));
}

// ---------------------------------------------------------------------------
// 连通性测试：优先 GET /models；非 OpenAI 网关无 /models 时改测 /chat/completions。
// ---------------------------------------------------------------------------

export type ModelConnectionTestResult =
  | { ok: true; count: number; baseUrl: string; warning?: string }
  | { ok: false; error: string };

const TEST_TIMEOUT_MS = 15_000;

/**
 * 测试某个接入点的连通性（优先 GET /models；非 OpenAI 网关无 /models 时改测 /chat/completions）。
 *
 * override：
 *   - endpointId：以该接入点**已保存**的配置为底，未传的 baseUrl / apiKey 沿用已保存值；
 *   - baseUrl / apiKey：待保存的编辑值，传入即覆盖（不落库）。
 *   - 都不传 = 测默认接入点的已保存配置。
 */
export async function testModelConnection(override?: {
  endpointId?: string;
  baseUrl?: string;
  apiKey?: string;
}): Promise<ModelConnectionTestResult> {
  try {
    let baseUrl: string;
    let apiKey: string;

    // 强制刷新缓存：配置页「保存后再测」必须读到最新落库值
    resetModelGatewayCache();
    const settings = await getModelApiSettings(true);
    const saved = override?.endpointId
      ? settings.endpoints.find((ep) => ep.id === override.endpointId)
      : settings.endpoints.find((ep) => ep.isDefault) ?? settings.endpoints[0];

    if (!saved) {
      return { ok: false, error: `接入点不存在：${override?.endpointId}（可能已被删除，请刷新页面）` };
    }

    const savedKey = effectiveEndpointApiKey(saved);
    baseUrl = normalizeBaseUrl(override?.baseUrl !== undefined ? override.baseUrl : saved.baseUrl);
    apiKey = override?.apiKey !== undefined ? override.apiKey.trim() : savedKey;

    // Key 允许为空：内部网关仅凭地址即可调用，空 Key 走匿名探测（headers 不带 Authorization）

    // 1) 优先测 /models（OpenAI 兼容网关的标准能力）
    const modelsUrl = `${baseUrl}/models`;
    const modelsHeaders: Record<string, string> = {};
    if (apiKey) modelsHeaders.Authorization = `Bearer ${apiKey}`;
    const response = await fetchWithTimeout(
      modelsUrl,
      { method: 'GET', headers: modelsHeaders },
      TEST_TIMEOUT_MS
    );
    if (response.ok) {
      const text = await response.text();
      let count = 0;
      try {
        const payload = JSON.parse(text) as { data?: unknown[] };
        count = Array.isArray(payload.data) ? payload.data.length : 0;
      } catch {
        // 非 JSON 也视为连通
      }
      return { ok: true, count, baseUrl };
    }

    const modelsErrorText = await response.text();
    if (response.status === 401 || response.status === 403) {
      return { ok: false, error: `模型接口 ${response.status}: ${modelsErrorText.slice(0, 300)}` };
    }

    const modelsMissing = response.status === 404 || response.status === 405 || response.status === 501;

    // 2) /models 不可用（非 OpenAI 网关常见）→ 探测 /chat/completions 是否可达
    const chatUrl = `${baseUrl}/chat/completions`;
    try {
      const chatResponse = await fetchWithTimeout(
        chatUrl,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          },
          // 故意不带有效模型 ID：只验证端点与鉴权是否可达，正常会返回 200 / 400 / 422
          body: JSON.stringify({
            model: '__connectivity_test__',
            messages: [{ role: 'user', content: 'hi' }],
            max_tokens: 1,
          }),
        },
        TEST_TIMEOUT_MS
      );

      if (chatResponse.ok || chatResponse.status === 400 || chatResponse.status === 422) {
        return {
          ok: true,
          count: 0,
          baseUrl,
          warning: 'chat/completions 可用，但该接入点不支持 /models 模型列表。请在该接入点下手动添加模型后使用。',
        };
      }

      const chatText = await chatResponse.text().catch(() => '');
      return {
        ok: false,
        error:
          `模型接口不可用：${modelsUrl} 返回 ${response.status}；聊天接口 ${chatUrl} 返回 ${chatResponse.status}：` +
          `${chatText.slice(0, 200) || modelsErrorText.slice(0, 200)}。` +
          `请检查 API 地址：可填 Base URL（如 https://xxx/v1）或完整端点（…/chat/completions）。`,
      };
    } catch (chatError) {
      return {
        ok: false,
        error:
          `模型接口 ${response.status}（${modelsMissing ? '无 /models 列表' : modelsErrorText.slice(0, 150)}），` +
          `聊天接口探测也失败：${chatError instanceof Error ? chatError.message : String(chatError)}。` +
          `请检查 API 地址是否为 Base URL（如 https://xxx/v1）或完整端点（…/chat/completions）。`,
      };
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '连接测试失败' };
  }
}

// ---------------------------------------------------------------------------
// 调用：所有模型统一走 OpenAI 兼容的 /chat/completions
// ---------------------------------------------------------------------------

/** 输出被预算截断时的兜底上限：思考型模型可能把整个预算耗在 reasoning 上 */
const MAX_ESCALATED_OUTPUT_TOKENS = 16_384;

type CompletionOutcome = {
  content: string;
  finishReason: string;
  completionTokens: number;
};

async function requestCompletion(
  model: string,
  messages: ChatMessage[],
  system: string,
  maxTokens: number,
  reasoningEffort: ReasoningEffort | undefined,
  baseUrl: string,
  apiKey: string,
  observer?: GenerationObserver
): Promise<CompletionOutcome> {
  const body: GenerationBody = {
    model,
    messages: [
      ...(system ? [{ role: 'system' as const, content: system }] : []),
      ...messages.map((m) => ({ role: m.role, content: m.content })),
    ],
    temperature: 0,
    max_tokens: maxTokens,
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
  };
  const serializedBody = JSON.stringify(body);
  const attempt = generationAttempt(body);
  // Fail closed: evidence must be durable before any model dispatch.
  await observer?.(attempt);
  let response: Response;
  try {
    response = await fetchWithTimeout(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      // Key 允许为空（内部网关仅凭地址调用）：无 Key 时不发 Authorization 头，
      // 避免 `Bearer ` 空凭据被严格网关误判为无效鉴权
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: serializedBody,
  });
  } catch (error) {
    await observer?.({ ...attempt, status: 'transport_uncertain' });
    throw error;
  }
  await observer?.({ ...attempt, status: 'response_received', responseAt: new Date().toISOString(), httpStatus: response.status });

  if (!response.ok) {
    const errorText = await readError(response);
    throw new ModelApiError(`Model API ${response.status}: ${errorText.slice(0, 800)}`, response.status, parseRetryAfterMs(response));
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
    usage?: { completion_tokens?: number };
  };
  return {
    content: String(data?.choices?.[0]?.message?.content ?? '').trim(),
    finishReason: String(data?.choices?.[0]?.finish_reason ?? ''),
    completionTokens: Number(data?.usage?.completion_tokens ?? 0),
  };
}

async function callChatCompletions(
  model: string,
  messages: ChatMessage[],
  systemPrompt: string | null | undefined,
  reasoningEffort?: ReasoningEffort,
  shouldAbort?: () => boolean,
  observer?: GenerationObserver
) {
  // 空 systemPrompt = zero-shot：不带 system 消息
  const system = String(systemPrompt || '').trim();
  const { baseUrl, apiKey, dedicated } = await resolveApiConfigForModel(model);
  // 按网关凭据分桶：生成(nlp) 与 评测(model) 是两套独立配额，不能共用一个桶互相挤占
  const bucket = resolveLimiterBucket({ baseUrl, apiKey, dedicated });

  let maxTokens = outputTokenBudget(reasoningEffort);

  // 限流：网关按「每用户 60 RPM」硬限流，超限直接 429。
  // 同一凭据的调用在同一桶内排队，把速率压在配额以下，从源头避免整批撞墙。
  if (!(await acquireModelRequestSlot(shouldAbort, bucket))) {
    throw new RunCancelledDuringQueueError();
  }

  let outcome = await requestCompletion(model, messages, system, maxTokens, reasoningEffort, baseUrl, apiKey, observer);

  // 思考型模型（GLM / DeepSeek）可能把整个 max_tokens 预算耗在 reasoning 上，
  // 返回 finish_reason=length 且 content 为空 —— 表现为「评审输出为空 → 解析失败」。
  // 这种情况下翻倍预算再试一次（最多到 MAX_ESCALATED_OUTPUT_TOKENS），
  // 让思考完还有空间写结论。
  while (
    !outcome.content &&
    outcome.finishReason === 'length' &&
    maxTokens < MAX_ESCALATED_OUTPUT_TOKENS
  ) {
    maxTokens = Math.min(MAX_ESCALATED_OUTPUT_TOKENS, maxTokens * 2);
    console.warn(
      `[model-gateway] ${model} 输出被预算截断（reasoning 吃满 ${outcome.completionTokens} tokens），提升 max_tokens 到 ${maxTokens} 重试`
    );
    if (!(await acquireModelRequestSlot(shouldAbort, bucket))) {
      throw new RunCancelledDuringQueueError();
    }
    outcome = await requestCompletion(model, messages, system, maxTokens, reasoningEffort, baseUrl, apiKey, observer);
  }

  // 提升到上限仍是空内容：保留可诊断的信息，别让上层只看到「空字符串」
  if (!outcome.content && outcome.finishReason === 'length') {
    console.warn(
      `[model-gateway] ${model} 在 max_tokens=${maxTokens} 下仍无最终内容（reasoning 吃满预算），该次判定将记为无法评测`
    );
  }

  return outcome.content;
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
  const { baseUrl, apiKey, dedicated } = await resolveApiConfigForModel(model);
  const bucket = resolveLimiterBucket({ baseUrl, apiKey, dedicated });

  // 与评测共用同一凭据的桶：追问对话也占用该 Key 的 RPM 配额，
  // 但不同网关（生成/评测）各自独立，不会互相挤占
  if (!(await acquireModelRequestSlot(undefined, bucket))) {
    throw new RunCancelledDuringQueueError();
  }

  let maxTokens = chatOutputBudget(input.reasoningEffort);
  let outcome = await requestCompletion(model, input.messages, system, maxTokens, input.reasoningEffort, baseUrl, apiKey);

  // 追问同样可能被 reasoning 吃空预算：翻倍重试到上限
  while (!outcome.content && outcome.finishReason === 'length' && maxTokens < MAX_ESCALATED_OUTPUT_TOKENS) {
    maxTokens = Math.min(MAX_ESCALATED_OUTPUT_TOKENS, maxTokens * 2);
    if (!(await acquireModelRequestSlot(undefined, bucket))) throw new RunCancelledDuringQueueError();
    outcome = await requestCompletion(model, input.messages, system, maxTokens, input.reasoningEffort, baseUrl, apiKey);
  }

  return outcome.content;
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
  const rawModelOutput = await callChatCompletions(
    model,
    input.messages,
    input.systemPrompt,
    input.reasoningEffort,
    input.shouldAbort,
    input.onGenerationAttempt
  );

  return {
    model,
    rawModelOutput,
    latencyMs: Date.now() - startedAt,
  };
}
