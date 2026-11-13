export type Provider = 'claude' | 'codex';

export type ModelOption = {
  id: string;
  name: string;
  vendor: string;
  note?: string;
};

export type ModelCatalog = Record<Provider, ModelOption[]>;

export const MODELS_STORAGE_KEY = 'prompteval.models.v1';

const EMPTY_CATALOG: ModelCatalog = { codex: [], claude: [] };

export function isProviderValue(value: unknown): value is Provider {
  return value === 'codex' || value === 'claude';
}

/**
 * 内置模型配置已清空，模型列表完全由用户自己维护（存本地）。
 * 返回的数组可直接用于渲染，未配置时是空数组。
 */
export function readModelCatalog(): ModelCatalog {
  if (typeof window === 'undefined') return { ...EMPTY_CATALOG };
  try {
    const raw = window.localStorage.getItem(MODELS_STORAGE_KEY);
    if (!raw) return { ...EMPTY_CATALOG };
    const parsed = JSON.parse(raw) as Partial<ModelCatalog>;
    return {
      codex: sanitizeList(parsed?.codex),
      claude: sanitizeList(parsed?.claude),
    };
  } catch {
    return { ...EMPTY_CATALOG };
  }
}

function sanitizeList(value: unknown): ModelOption[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const list: ModelOption[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') continue;
    const id = String((item as ModelOption).id || '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    list.push({
      id,
      name: String((item as ModelOption).name || id).trim() || id,
      vendor: String((item as ModelOption).vendor || '').trim(),
      note: (item as ModelOption).note ? String((item as ModelOption).note) : undefined,
    });
  }
  return list;
}

export function saveModelCatalog(catalog: ModelCatalog) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MODELS_STORAGE_KEY, JSON.stringify(catalog));
  } catch {
    // ignore storage errors
  }
}

export function findModelMeta(catalog: ModelCatalog, provider: Provider, modelId: string) {
  return catalog[provider]?.find((item) => item.id === modelId);
}

export function providerLabel(provider: Provider) {
  return provider === 'codex' ? 'Codex' : 'Claude';
}
