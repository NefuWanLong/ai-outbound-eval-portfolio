/**
 * API 接入点（ModelApiEndpoint）的纯函数层：类型、解析、旧列投影、合并。
 * 不依赖 db / 网络，供网关（读）与写入层（写）共同使用，避免两者互相引用。
 *
 * 真源切换：model_settings.api_endpoints 为 '[]'（从未在新页面保存过 / env-only）时，读取侧把旧列
 * base_url + api_key + custom_models 惰性投影成接入点列表；一旦非空它就是唯一真源。
 * 写入侧每次保存都把接入点列表投影回旧列（代码回滚后旧构建仍可读）。
 */

export type EndpointModel = { id: string; name?: string };

export type RateLimitTier = 'global' | 'dedicated';

/** 一个 API 接入点 = 一个网关地址 + 一把 Key，下面挂若干模型 */
export type ModelApiEndpoint = {
  id: string;
  /** 展示名（如「内部网关」）；缺省由地址派生 */
  name: string;
  /** 归一化后的 API 根（已剥端点后缀、已补 /v1） */
  baseUrl: string;
  apiKey: string;
  /** 手动模型清单；与 GET /models 自动发现的结果取并集 */
  models: EndpointModel[];
  /** 模型无法按清单 / 地址前缀归属时的兜底接入点；有且仅有一个 */
  isDefault?: boolean;
  /** 限流档位：global = 保守档（已知 60 RPM 硬限流），dedicated = 宽松档 */
  rateLimitTier: RateLimitTier;
  /**
   * 由旧参数（customModels）找不到现成接入点时自动新建的标记。这类接入点在模型全部迁走后会被自动清理；
   * 用户显式创建的接入点没有此标记，永远不会被自动删除。
   */
  autoCreated?: true;
};

export const DEFAULT_ENDPOINT_ID = 'default';
export const DEFAULT_MODEL_GATEWAY_URL = 'https://model.zhenguanyu.com/v1';

const ENDPOINT_SUFFIXES = ['/chat/completions', '/messages', '/completions', '/responses', '/embeddings'];

/**
 * 用户可能把完整端点（如 …/v1/chat/completions）填进 Base URL：先剥掉端点后缀得到 API 根，
 * 避免在端点后面再盲拼 /v1/models 导致 404。剥出的根原样使用（有的网关版本段不是 /v1）。
 */
export function normalizeBaseUrl(configured: string): string {
  const trimmed = (configured || '').trim().replace(/\/+$/, '');
  if (!trimmed) return DEFAULT_MODEL_GATEWAY_URL;
  const lower = trimmed.toLowerCase();
  for (const suffix of ENDPOINT_SUFFIXES) {
    if (lower.endsWith(suffix)) {
      const root = trimmed.slice(0, trimmed.length - suffix.length).replace(/\/+$/, '');
      return root || DEFAULT_MODEL_GATEWAY_URL;
    }
  }
  // 已带版本段（/v1、/v2…）→ 原样使用；否则按 OpenAI 惯例补 /v1
  if (/\/v\d+$/i.test(trimmed)) return trimmed;
  return `${trimmed}/v1`;
}

/** 从接入点地址生成可读名称：https://host/api/svc/v1 → host/api/svc */
export function endpointNameFromUrl(baseUrl: string): string {
  return baseUrl.replace(/^https?:\/\//i, '').replace(/\/v\d+$/i, '');
}

/** 运行时安全取字符串：null / undefined → ''，其余 String().trim()（入参来自 JSON，类型不可信） */
function str(value: unknown): string {
  return value === undefined || value === null ? '' : String(value).trim();
}

export function isRateLimitTier(value: unknown): value is RateLimitTier {
  return value === 'global' || value === 'dedicated';
}

/** undefined / 非数组 = 未传（保持不变）；数组（含空数组）= 整包替换 */
export function parseEndpointModels(value: unknown): EndpointModel[] | null {
  if (!Array.isArray(value)) return null;
  const result: EndpointModel[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    const item = raw as { id?: unknown; name?: unknown } | null;
    const id = str(item?.id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const name = str(item?.name);
    result.push(name ? { id, name } : { id });
  }
  return result;
}

function omitDefault(ep: ModelApiEndpoint): ModelApiEndpoint {
  const copy = { ...ep };
  delete copy.isDefault;
  return copy;
}

/**
 * 保证「恰好一个默认接入点」：
 *   - preferId（本次被显式设为默认的接入点）存在 → 它
 *   - 否则：多个取第一个；没有则第一个接入点成为默认
 */
export function normalizeDefaultEndpoint(endpoints: ModelApiEndpoint[], preferId?: string): ModelApiEndpoint[] {
  if (endpoints.length === 0) return endpoints;
  const preferredIndex = preferId ? endpoints.findIndex((ep) => ep.id === preferId) : -1;
  const defaultIndex =
    preferredIndex >= 0 ? preferredIndex : endpoints.findIndex((ep) => ep.isDefault);
  return endpoints.map((ep, index) => {
    if (index === (defaultIndex >= 0 ? defaultIndex : 0)) return ep.isDefault ? ep : { ...ep, isDefault: true };
    return ep.isDefault ? omitDefault(ep) : ep;
  });
}

/** 默认接入点（兜底归属的那个）；列表为空时 undefined */
export function defaultEndpointOf(endpoints: ModelApiEndpoint[]): ModelApiEndpoint | undefined {
  return endpoints.find((ep) => ep.isDefault) ?? endpoints[0];
}

/** 解析已落库的 api_endpoints：结构不合法的条目丢弃，id 缺失 / 重复时补齐 */
export function parseStoredEndpoints(value: unknown): ModelApiEndpoint[] {
  if (!Array.isArray(value)) return [];
  const result: ModelApiEndpoint[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const raw = item as Record<string, unknown> | null;
    const baseUrl = str(raw?.baseUrl);
    if (!baseUrl) continue;
    let id = str(raw?.id);
    if (!id) id = `ep-${result.length + 1}`;
    let n = 2;
    while (seen.has(id)) id = `ep-${result.length + 1}-${n++}`;
    seen.add(id);
    const normalizedUrl = normalizeBaseUrl(baseUrl);
    const name = str(raw?.name);
    result.push({
      id,
      name: name || endpointNameFromUrl(normalizedUrl),
      baseUrl: normalizedUrl,
      apiKey: str(raw?.apiKey),
      models: parseEndpointModels(raw?.models) ?? [],
      ...(raw?.isDefault === true ? { isDefault: true } : {}),
      ...(raw?.autoCreated === true ? { autoCreated: true as const } : {}),
      rateLimitTier: isRateLimitTier(raw?.rateLimitTier) ? raw.rateLimitTier : 'dedicated',
    });
  }
  return normalizeDefaultEndpoint(result);
}

/** 旧结构的「自定义模型」（兼容视图，baseUrl/apiKey 是模型级的独立配置） */
export type LegacyCustomModel = {
  id: string;
  name?: string;
  baseUrl?: string;
  apiKey?: string;
};

export function parseLegacyCustomModels(value: unknown): LegacyCustomModel[] {
  if (!Array.isArray(value)) return [];
  const result: LegacyCustomModel[] = [];
  for (const item of value) {
    const raw = item as { id?: unknown; name?: unknown; baseUrl?: unknown; apiKey?: unknown } | null;
    const id = str(raw?.id);
    if (!id) continue;
    const model: LegacyCustomModel = { id };
    const name = str(raw?.name);
    if (name) model.name = name;
    const baseUrl = str(raw?.baseUrl);
    if (baseUrl) model.baseUrl = baseUrl;
    const apiKey = str(raw?.apiKey);
    if (apiKey) model.apiKey = apiKey;
    result.push(model);
  }
  return result;
}

/**
 * 旧列 → 接入点列表的投影（api_endpoints 尚未落库时使用）：
 *   * 全局 base_url / api_key（为空回退 env）→ 默认接入点 "default"（tier=global）
 *   * 自带 baseUrl 或 apiKey 的自定义模型：有效配置 = 自带值回退默认接入点值。
 *     - 有效配置与默认接入点相同（如只填了一把和全局一样的 Key）→ 默认接入点下的手动模型，不另建接入点
 *     - 否则按「有效地址 + 有效 Key」分组 → 独立接入点（tier=dedicated）
 *   * 其余自定义模型 → 默认接入点下的手动模型
 *
 * 归一化地址作比较，所以「host」「host/v1」「host/v1/chat/completions」落进同一组。
 */
export function projectLegacyConfigToEndpoints(legacy: {
  baseUrl?: string | null;
  apiKey?: string | null;
  customModels?: unknown;
}): ModelApiEndpoint[] {
  const defaultUrl = legacy.baseUrl ? normalizeBaseUrl(legacy.baseUrl) : normalizeBaseUrl(process.env.MODEL_BASE_URL || '');
  const defaultKey = (legacy.apiKey || '').trim() || (process.env.MODEL_API_KEY || '').trim();
  const defaultModels: EndpointModel[] = [];
  const groups: Array<{ baseUrl: string; apiKey: string; models: EndpointModel[] }> = [];

  for (const custom of parseLegacyCustomModels(legacy.customModels)) {
    const ownBaseUrl = custom.baseUrl?.trim() || '';
    const ownApiKey = custom.apiKey?.trim() || '';
    const entry: EndpointModel = custom.name ? { id: custom.id, name: custom.name } : { id: custom.id };
    if (!ownBaseUrl && !ownApiKey) {
      defaultModels.push(entry);
      continue;
    }
    const baseUrl = ownBaseUrl ? normalizeBaseUrl(ownBaseUrl) : defaultUrl;
    const apiKey = ownApiKey || defaultKey;
    if (baseUrl === defaultUrl && apiKey === defaultKey) {
      defaultModels.push(entry);
      continue;
    }
    const group = groups.find((item) => item.baseUrl === baseUrl && item.apiKey === apiKey);
    if (group) group.models.push(entry);
    else groups.push({ baseUrl, apiKey, models: [entry] });
  }

  const endpoints: ModelApiEndpoint[] = [
    {
      id: DEFAULT_ENDPOINT_ID,
      name: endpointNameFromUrl(defaultUrl),
      baseUrl: defaultUrl,
      apiKey: defaultKey,
      models: defaultModels,
      isDefault: true,
      rateLimitTier: 'global',
    },
  ];
  groups.forEach((group, index) => {
    endpoints.push({
      id: `ep-legacy-${index + 1}`,
      name: endpointNameFromUrl(group.baseUrl),
      baseUrl: group.baseUrl,
      apiKey: group.apiKey,
      models: group.models,
      rateLimitTier: 'dedicated',
    });
  });
  return endpoints;
}

/**
 * 接入点列表 → 旧列投影（回滚兼容）：
 *   * 默认接入点 → base_url / api_key
 *   * 所有接入点的手动模型 → custom_models。默认接入点下的不带 baseUrl / apiKey（= 继承全局，与旧结构一致）；
 *     其余接入点下的带上该接入点的 baseUrl / apiKey
 * 与 projectLegacyConfigToEndpoints 互逆（往返一致）。
 */
export function projectEndpointsToLegacyColumns(endpoints: ModelApiEndpoint[]) {
  const fallback = defaultEndpointOf(endpoints);
  const ordered = fallback ? [fallback, ...endpoints.filter((ep) => ep !== fallback)] : endpoints;
  const customModels: Array<LegacyCustomModel & { baseUrl?: string; apiKey?: string }> = [];
  const seen = new Set<string>();
  for (const ep of ordered) {
    for (const model of ep.models) {
      if (seen.has(model.id)) continue;
      seen.add(model.id);
      customModels.push(ep === fallback ? { ...model } : { ...model, baseUrl: ep.baseUrl, apiKey: ep.apiKey });
    }
  }
  return {
    baseUrl: fallback?.baseUrl ?? DEFAULT_MODEL_GATEWAY_URL,
    apiKey: fallback?.apiKey ?? '',
    customModels,
  };
}

/** DB 行 → 生效的接入点列表：api_endpoints 非空且可解析 → 它；否则旧列投影（至少含默认接入点） */
export function endpointsFromRow(
  row: { base_url?: unknown; api_key?: unknown; custom_models?: unknown; api_endpoints?: unknown } | null | undefined
): ModelApiEndpoint[] {
  const stored = Array.isArray(row?.api_endpoints) ? parseStoredEndpoints(row.api_endpoints) : [];
  if (stored.length > 0) return stored;
  return projectLegacyConfigToEndpoints({
    baseUrl: row?.base_url ? String(row.base_url) : null,
    apiKey: row?.api_key ? String(row.api_key) : null,
    customModels: row?.custom_models,
  });
}

/** 生成不与现有接入点冲突的 id */
export function nextEndpointId(existing: ModelApiEndpoint[]): string {
  const used = new Set(existing.map((item) => item.id));
  let n = existing.length + 1;
  while (used.has(`ep-${n}`)) n += 1;
  return `ep-${n}`;
}

/** 写入参数里的一个接入点条目：只含要改的字段（入参来自 JSON，字段类型运行时再校验） */
export type RawEndpointPatch = {
  id?: unknown;
  name?: unknown;
  baseUrl?: unknown;
  apiKey?: unknown;
  models?: unknown;
  isDefault?: unknown;
  rateLimitTier?: unknown;
  autoCreated?: unknown;
};

/**
 * 把一条接入点更新合入列表（字段级：只覆盖传入的字段）。返回新数组，不修改入参。
 *   - id 不传 / 不存在 → 新增（插到末尾，或 options.insertAt 指定的位置）
 *   - name 传空串 / null → 回退为地址派生名
 *   - baseUrl 改了且未显式改名、当前名又是（空的或）旧地址派生的 → 名称跟随地址
 *   - apiKey 传 '' = 清除；不传 / null = 不动
 *   - models 传了（含空数组）= 整包替换该接入点清单
 */
export function mergeEndpoint(
  current: ModelApiEndpoint[],
  raw: RawEndpointPatch,
  options: { insertAt?: number } = {}
): ModelApiEndpoint[] {
  const id = str(raw.id) || nextEndpointId(current);
  const index = current.findIndex((item) => item.id === id);
  const base: ModelApiEndpoint =
    index >= 0
      ? current[index]
      : { id, name: '', baseUrl: DEFAULT_MODEL_GATEWAY_URL, apiKey: '', models: [], rateLimitTier: 'dedicated' };

  const next: ModelApiEndpoint = { ...base, id };

  // 地址先算：名称没显式传、且原名是空或由旧地址派生 → 名称跟随新地址
  let nameFollowsUrl = false;
  if (raw.baseUrl !== undefined && raw.baseUrl !== null && str(raw.baseUrl)) {
    nameFollowsUrl = raw.name === undefined && (!base.name || base.name === endpointNameFromUrl(base.baseUrl));
    next.baseUrl = normalizeBaseUrl(str(raw.baseUrl));
  }
  // 名称：传了 → 用传入的（空串回退为地址派生名）；没传 → 需要时跟随地址；新接入点缺省 = 地址派生名
  if (raw.name !== undefined && raw.name !== null) next.name = str(raw.name) || endpointNameFromUrl(next.baseUrl);
  else if (nameFollowsUrl || !next.name) next.name = endpointNameFromUrl(next.baseUrl);

  if (raw.apiKey !== undefined && raw.apiKey !== null) next.apiKey = str(raw.apiKey);
  const models = parseEndpointModels(raw.models);
  if (models) next.models = models;
  if (raw.isDefault === true) next.isDefault = true;
  else if (raw.isDefault === false) delete next.isDefault;
  if (isRateLimitTier(raw.rateLimitTier)) next.rateLimitTier = raw.rateLimitTier;
  if (raw.autoCreated === true) next.autoCreated = true;

  const copy = current.slice();
  if (index >= 0) copy[index] = next;
  else copy.splice(options.insertAt ?? copy.length, 0, next);
  return copy;
}

/**
 * 在手动清单上按 id 合入一条：name 传 undefined = 保持原展示名（新模型则无展示名），传空串 = 清除展示名。
 * 已存在 → 原位更新（保留顺序）；不存在 → 追加到末尾
 */
function upsertModelEntry(models: EndpointModel[], modelId: string, name: string | undefined): EndpointModel[] {
  const list = models.slice();
  const index = list.findIndex((item) => item.id === modelId);
  const resolved = index >= 0 && name === undefined ? list[index].name || '' : name ?? '';
  const entry: EndpointModel = resolved ? { id: modelId, name: resolved } : { id: modelId };
  if (index >= 0) list[index] = entry;
  else list.push(entry);
  return list;
}

/**
 * 旧参数 customModels 的一条 → 合入接入点列表。沿用旧写入层的字段级合并语义，只是落点从「扁平清单」变成「接入点 + 清单」：
 *   - 模型现有归属：在默认接入点 → 无独立配置；在其它接入点 → 独立配置 = 该接入点的 (baseUrl, apiKey)
 *   - raw.baseUrl / raw.apiKey：不传 = 保持；null / 空串 = 清除（回退默认接入点的值）；非空 = 设置
 *   - 有效配置 (baseUrl, apiKey) 与默认接入点相同 → 默认接入点下的手动模型；
 *     否则归入配置完全相同的接入点，没有则新建独立接入点（插在默认接入点之后，标记 autoCreated）
 *   - 一个模型只在一个接入点的清单里：落点变了就从原接入点移除（展示名跟着走）
 */
function mergeLegacyCustomModel(current: ModelApiEndpoint[], raw: Record<string, unknown>): ModelApiEndpoint[] {
  const modelId = str(raw.id);
  if (!modelId) return current;
  const fallback = defaultEndpointOf(current);
  const defaultUrl = fallback?.baseUrl ?? DEFAULT_MODEL_GATEWAY_URL;
  const defaultKey = fallback?.apiKey ?? '';

  // 现有归属（与路由一致：默认接入点优先）
  const ordered = fallback ? [fallback, ...current.filter((ep) => ep !== fallback)] : current;
  const owner = ordered.find((ep) => ep.models.some((item) => item.id === modelId));
  const onOwnEndpoint = owner !== undefined && owner !== fallback;
  // 模型现有的展示名：迁接入点 / 只改地址或 Key 时要跟着走
  const previousName = owner?.models.find((item) => item.id === modelId)?.name;
  // 不传 = 保持；null / 空串 = 清除
  const resolveOwn = (value: unknown, previous: string) => (value === undefined ? previous : value === null ? '' : str(value));
  const ownUrl = resolveOwn(raw.baseUrl, onOwnEndpoint ? owner.baseUrl : '');
  const ownKey = resolveOwn(raw.apiKey, onOwnEndpoint ? owner.apiKey : '');
  const baseUrl = ownUrl ? normalizeBaseUrl(ownUrl) : defaultUrl;
  const apiKey = ownKey || defaultKey;
  // 展示名：不传 = 沿用现有的（新模型则无展示名）；传空串 = 清除
  const name = raw.name === undefined ? previousName : str(raw.name);

  const target = current.find((ep) => ep.baseUrl === baseUrl && ep.apiKey === apiKey);
  // 落点变了 → 先从所有清单里摘掉（一个模型只归属一个接入点）；留在原接入点则原位更新
  const base = target === owner ? current : current.map((ep) => ({ ...ep, models: ep.models.filter((item) => item.id !== modelId) }));
  if (target) {
    return pruneAutoCreatedEndpoints(mergeEndpoint(base, { id: target.id, models: upsertModelEntry(target.models, modelId, name) }));
  }
  // 旧参数找不到现成接入点时自动新建（带 autoCreated：模型日后再迁走、清单清空后可一并清理，避免每改一次地址就多一个空接入点）
  return pruneAutoCreatedEndpoints(
    mergeEndpoint(
      base,
      { baseUrl, apiKey, models: upsertModelEntry([], modelId, name), rateLimitTier: 'dedicated', autoCreated: true },
      { insertAt: fallback ? 1 : 0 }
    )
  );
}

/**
 * 清理由旧参数自动新建、且模型已全部迁走的接入点（见 mergeLegacyCustomModel）。
 * 仍持有模型的、或用户显式创建的接入点不受影响。
 */
function pruneAutoCreatedEndpoints(endpoints: ModelApiEndpoint[]): ModelApiEndpoint[] {
  return endpoints.filter((ep) => !(ep.autoCreated === true && ep.models.length === 0));
}

/** 写入参数：字段「不传 = 不修改」 */
export interface UpsertModelSettingsParams {
  /** @deprecated 兼容：改默认接入点地址。新代码用 apiEndpoints */
  baseUrl?: string | null;
  /** @deprecated 兼容：改默认接入点 Key。新代码用 apiEndpoints */
  apiKey?: string | null;
  /** 合并语义：按 id 字段级合入接入点列表（不传 id = 新增） */
  apiEndpoints?: unknown[] | null;
  /** true 时 apiEndpoints 整包替换接入点列表（每条必须带 baseUrl；空列表视为误传、忽略） */
  apiEndpointsReplace?: boolean;
  /** 按 id 删除接入点 */
  apiEndpointsRemove?: string[] | null;
  /** @deprecated 兼容：合入模型清单（落点见 mergeLegacyCustomModel） */
  customModels?: unknown[] | null;
  customModelsReplace?: boolean;
  customModelsRemove?: string[] | null;
  /** 整包替换语义 */
  disabledModels?: unknown[] | null;
  /** 合并语义：传入 key 覆盖同名 */
  modelCategories?: Record<string, unknown> | null;
  /** 删除这些 key 的模型分类 */
  modelCategoriesUnset?: string[] | null;
  /** 合并语义：自动发现模型的展示名覆盖 { "model-xxx": "展示名" }（不影响路由归属） */
  modelDisplayNames?: Record<string, unknown> | null;
  /** 删除这些 key 的展示名覆盖（回退为模型 ID 推断名） */
  modelDisplayNamesUnset?: string[] | null;
  /** 合并语义：移除自动发现模型 { "model-xxx": true }（合并列表时跳过；手动清单不受影响） */
  discoveredModelsRemoved?: Record<string, unknown> | null;
  /** 恢复这些已移除的自动发现模型（删除排除清单中的 key，重新参与自动发现） */
  discoveredModelsRemovedUnset?: string[] | null;
}

/**
 * 纯计算：给定当前生效的接入点列表与写入参数，得到新的接入点列表（已保证恰好一个默认接入点）。
 * 与 I/O 分离，便于单测合并语义。
 *
 * 兼容旧参数的映射：
 *   - baseUrl / apiKey → 默认接入点
 *   - customModels → 见 mergeLegacyCustomModel；customModelsReplace = 清空所有接入点的清单后再合入
 *   - customModelsRemove → 从所有接入点的清单删除
 */
export function applyEndpointParams(
  current: ModelApiEndpoint[],
  params: UpsertModelSettingsParams
): ModelApiEndpoint[] {
  let endpoints = current.map((ep) => ({ ...ep, models: ep.models.slice() }));
  const apiEndpoints = Array.isArray(params.apiEndpoints)
    ? (params.apiEndpoints.filter((item) => item && typeof item === 'object') as RawEndpointPatch[])
    : null;
  // 本次被显式设为默认的接入点（最后一条 isDefault: true 的胜出）
  let explicitDefaultId: string | undefined;

  if (params.apiEndpointsReplace === true && apiEndpoints) {
    // 整包替换：每条必须带地址；空列表 / 全部无效视为误传，忽略（清空接入点 = 清空所有 Key，不能因为一个空数组发生）
    const replaceList = apiEndpoints.filter((raw) => str(raw.baseUrl));
    if (replaceList.length > 0) {
      endpoints = [];
      for (const raw of replaceList) {
        endpoints = mergeEndpoint(endpoints, raw);
        if (raw.isDefault === true) explicitDefaultId = endpoints[endpoints.length - 1].id;
      }
      return normalizeDefaultEndpoint(endpoints, explicitDefaultId);
    }
  }

  if (apiEndpoints) {
    for (const raw of apiEndpoints) {
      // 既没有 id（定位已有接入点）也没有地址（新建所需）→ 无从处理，跳过
      if (!str(raw.id) && !str(raw.baseUrl)) continue;
      const before = endpoints;
      endpoints = mergeEndpoint(endpoints, raw);
      if (raw.isDefault === true) {
        // 已有接入点按 id 定位；新建的 = 列表里新出现的那个
        explicitDefaultId = str(raw.id) && before.some((ep) => ep.id === str(raw.id))
          ? str(raw.id)
          : endpoints.find((ep) => !before.some((old) => old.id === ep.id))?.id;
      }
    }
  }
  const defaultId = () => defaultEndpointOf(endpoints)?.id;
  if (typeof params.baseUrl === 'string' && params.baseUrl.trim()) {
    endpoints = mergeEndpoint(endpoints, { id: defaultId(), baseUrl: params.baseUrl });
  }
  if (typeof params.apiKey === 'string') {
    endpoints = mergeEndpoint(endpoints, { id: defaultId(), apiKey: params.apiKey });
  }
  if (Array.isArray(params.customModels)) {
    if (params.customModelsReplace === true) {
      endpoints = endpoints.map((ep) => ({ ...ep, models: [] }));
    }
    for (const raw of params.customModels) {
      if (raw && typeof raw === 'object') endpoints = mergeLegacyCustomModel(endpoints, raw as Record<string, unknown>);
    }
  }
  const removeModelIds = new Set(
    (Array.isArray(params.customModelsRemove) ? params.customModelsRemove : []).map((item) => str(item)).filter(Boolean)
  );
  if (removeModelIds.size > 0) {
    endpoints = endpoints.map((ep) => ({ ...ep, models: ep.models.filter((item) => !removeModelIds.has(item.id)) }));
  }
  const removeEndpointIds = new Set(
    (Array.isArray(params.apiEndpointsRemove) ? params.apiEndpointsRemove : []).map((item) => str(item)).filter(Boolean)
  );
  if (removeEndpointIds.size > 0) endpoints = endpoints.filter((ep) => !removeEndpointIds.has(ep.id));
  // 被设为默认的接入点随后又被删除 → 回到原有规则
  if (explicitDefaultId && !endpoints.some((ep) => ep.id === explicitDefaultId)) explicitDefaultId = undefined;

  return normalizeDefaultEndpoint(endpoints, explicitDefaultId);
}
