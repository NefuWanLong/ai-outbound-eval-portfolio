'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  Loader2,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Save,
  Star,
  Trash2,
  XCircle,
} from 'lucide-react';
import { AppSidebar } from '@/components/AppSidebar';
import { Select } from '@/components/Select';
import { useCurrentUser } from '@/lib/use-current-user';
import { normalizeBaseUrl } from '@/lib/model-endpoints';

type RateLimitTier = 'global' | 'dedicated';

/** 接入点的对外形态（服务端下发，Key 已脱敏，永不下发明文） */
type Endpoint = {
  id: string;
  name: string;
  baseUrl: string;
  apiKeyMasked: string;
  hasKey: boolean;
  /** 该接入点下的手动模型清单 */
  models: Array<{ id: string; name?: string }>;
  isDefault: boolean;
  rateLimitTier: RateLimitTier;
};

type ModelCategory = 'generator' | 'eval' | 'scenario' | 'both';

type ModelRow = {
  id: string;
  name: string;
  /** 归属的接入点 */
  endpointId: string;
  /** manual = 手动清单里列出；discovered = 接入点 GET /models 自动发现 */
  source: 'manual' | 'discovered';
  category?: ModelCategory;
  disabled?: boolean;
};

type EndpointModelsError = { endpointId: string; endpointName: string; error: string };

type Settings = {
  apiEndpoints: Endpoint[];
  defaultEndpointId: string;
  defaultKeyFromEnv: boolean;
  disabledModels: string[];
  modelCategories: Record<string, ModelCategory>;
  /** 模型 ID → 自定义展示名（主要覆盖自动发现模型） */
  modelDisplayNames: Record<string, string>;
  /** 已移除的自动发现模型 ID（合并列表时跳过；手动清单不受影响） */
  discoveredModelsRemoved: string[];
};

const MODEL_CATEGORY_OPTIONS = [
  { value: 'both', label: '生成+测试' },
  { value: 'generator', label: '仅生成' },
  { value: 'eval', label: '仅测试' },
  { value: 'scenario', label: '场景评测' },
];

const CATEGORY_LABEL: Record<ModelCategory, string> = {
  generator: '仅生成',
  eval: '仅测试',
  scenario: '场景评测',
  both: '生成+测试',
};

/** 与 lib/model-gateway 的 categoryAllows 保持一致（client 端不引入 db 依赖，本地实现） */
function categoryAllows(category: ModelCategory, role: 'generator' | 'eval'): boolean {
  return category === 'both' || category === role;
}

const TIER_LABEL: Record<RateLimitTier, string> = {
  global: '保守：已知该网关有约 60 次/分钟的硬限流，按 50 次/分钟排队',
  dedicated: '宽松：该 Key 有独立或较宽的配额，按 240 次/分钟排队',
};

const TIER_OPTIONS = [
  { value: 'dedicated', label: '宽松' },
  { value: 'global', label: '保守' },
];

const inputCls =
  'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm outline-none focus:border-blue-500 disabled:opacity-60';
const inlineInputCls =
  'w-full min-w-[120px] rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-xs outline-none focus:border-blue-500 disabled:opacity-60';
const smallBtnCls =
  'inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50';

/** 接入点行内编辑态：apiKey 只在用户输入时才提交（留空 = 保持已保存的 Key） */
type EndpointEdit = { name: string; baseUrl: string; apiKey: string; rateLimitTier: RateLimitTier };

export default function ModelsConfigPage() {
  const { isAdmin } = useCurrentUser();

  const [settings, setSettings] = useState<Settings | null>(null);
  const [endpointEdits, setEndpointEdits] = useState<Record<string, EndpointEdit>>({});

  const [models, setModels] = useState<ModelRow[]>([]);
  const [endpointErrors, setEndpointErrors] = useState<EndpointModelsError[]>([]);
  const [modelsError, setModelsError] = useState('');
  const [modelsLoading, setModelsLoading] = useState(true);

  // 「添加接入点」表单
  const [newEpName, setNewEpName] = useState('');
  const [newEpUrl, setNewEpUrl] = useState('');
  const [newEpKey, setNewEpKey] = useState('');
  const [showNewKey, setShowNewKey] = useState(false);

  // 「手动添加模型」表单
  const [newModelId, setNewModelId] = useState('');
  const [newModelName, setNewModelName] = useState('');
  const [newModelEndpoint, setNewModelEndpoint] = useState('');

  /** 正在行内编辑展示名的模型 id（null = 没有在编辑）。手动 / 自动发现模型都可编辑 */
  const [editingNameId, setEditingNameId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');

  /** 正在行内修改所属接入点的模型 id（null = 没有在编辑） */
  const [movingId, setMovingId] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  /** 正在执行的按钮标识：只让对应按钮转圈，其余按钮置灰 */
  const [savingKey, setSavingKey] = useState('');
  const [testingKey, setTestingKey] = useState('');
  // 测试结果绑定到地址/Key 编辑指纹；Key 只参与指纹，不会展示或发送到客户端状态。
  const [testCounts, setTestCounts] = useState<Record<string, { count: number; revision: number; url: string }>>({});
  const editRevisionRef = useRef<Record<string, number>>({});

  function endpointRevision(id: string): number {
    return editRevisionRef.current[id] || 0;
  }

  function endpointUrl(id: string): string {
    const edit = endpointEdits[id];
    const saved = settingsRef.current?.apiEndpoints.find((ep) => ep.id === id);
    return normalizeBaseUrl(edit?.baseUrl.trim() || saved?.baseUrl || '');
  }
  // 仅记录自动发现模型在成功刷新后消失的情况；手动模型不参与失效判断。
  const [expiredModels, setExpiredModels] = useState<Set<string>>(new Set());
  const [callTests, setCallTests] = useState<Record<string, { loading?: boolean; ok?: boolean; latencyMs?: number; error?: string }>>({});
  const settingsRef = useRef<Settings | null>(null);
  const discoveredModelsRef = useRef<ModelRow[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/model-settings');
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || '读取模型配置失败（需要管理员权限）');
        return;
      }
      const nextSettings: Settings = {
        apiEndpoints: Array.isArray(data.apiEndpoints) ? data.apiEndpoints : [],
        defaultEndpointId: String(data.defaultEndpointId || ''),
        defaultKeyFromEnv: Boolean(data.defaultKeyFromEnv),
        disabledModels: Array.isArray(data.disabledModels) ? data.disabledModels : [],
        modelCategories: data.modelCategories || {},
        modelDisplayNames: data.modelDisplayNames || {},
        discoveredModelsRemoved: Array.isArray(data.discoveredModelsRemoved) ? data.discoveredModelsRemoved : [],
      };
      settingsRef.current = nextSettings;
      setSettings(nextSettings);
    } catch (err) {
      setError(err instanceof Error ? err.message : '读取模型配置失败');
    }
  }, []);

  const loadModels = useCallback(async (force = false) => {
    setModelsLoading(true);
    setModelsError('');
    try {
      // includeHidden=1：把隐藏模型也列出来（标记 disabled），否则藏了就找不回来
      const res = await fetch(`/api/models?includeHidden=1${force ? '&refresh=1' : ''}`);
      const data = await res.json();
      if (!res.ok || data.error) {
        setModelsError(String(data.error || '加载模型列表失败'));
        setModels([]);
        setEndpointErrors(Array.isArray(data.endpointErrors) ? data.endpointErrors : []);
        setTestCounts({});
        return;
      }
      const nextModels = Array.isArray(data.models) ? (data.models as ModelRow[]) : [];
      const nextErrors = Array.isArray(data.endpointErrors) ? data.endpointErrors : [];
      setModels(nextModels);
      setEndpointErrors(nextErrors);
      setTestCounts((prev) => {
        const next = { ...prev };
        for (const item of nextErrors) delete next[item.endpointId];
        return next;
      });
      if (force) {
        const currentDiscovered = new Set(nextModels.filter((model) => model.source === 'discovered').map((model) => `${model.endpointId}:${model.id}`));
        const manualIds = new Set((settingsRef.current?.apiEndpoints || []).flatMap((endpoint) => endpoint.models.map((model) => `${endpoint.id}:${model.id}`)));
        const expired = new Set<string>();
        for (const previous of discoveredModelsRef.current) {
          const key = `${previous.endpointId}:${previous.id}`;
          if (!currentDiscovered.has(key) && !manualIds.has(key) && !nextErrors.some((item: EndpointModelsError) => item.endpointId === previous.endpointId)) {
            expired.add(key);
          }
        }
        discoveredModelsRef.current = nextModels.filter((model) => model.source === 'discovered');
        setExpiredModels(expired);
      }
    } catch (err) {
      setModelsError(err instanceof Error ? err.message : '加载模型列表失败');
    } finally {
      setModelsLoading(false);
    }
  }, []);

  useEffect(() => {
    // 只读：页面加载只发 GET，不会写配置
    loadSettings();
    loadModels();
  }, [loadSettings, loadModels]);

  // 接入点行内编辑态：只补缺省行，不覆盖正在编辑的输入
  useEffect(() => {
    setEndpointEdits((prev) => {
      const next: Record<string, EndpointEdit> = {};
      let changed = false;
      for (const ep of settings?.apiEndpoints || []) {
        const old = prev[ep.id];
        if (old) {
          next[ep.id] = old;
        } else {
          next[ep.id] = { name: ep.name, baseUrl: ep.baseUrl, apiKey: '', rateLimitTier: ep.rateLimitTier };
          changed = true;
        }
      }
      return changed || Object.keys(next).length !== Object.keys(prev).length ? next : prev;
    });
  }, [settings?.apiEndpoints]);

  function applySettings(data: Record<string, unknown>) {
    setSettings({
      apiEndpoints: Array.isArray(data.apiEndpoints) ? (data.apiEndpoints as Endpoint[]) : [],
      defaultEndpointId: String(data.defaultEndpointId || ''),
      defaultKeyFromEnv: Boolean(data.defaultKeyFromEnv),
      disabledModels: Array.isArray(data.disabledModels) ? (data.disabledModels as string[]) : [],
      modelCategories: (data.modelCategories as Record<string, ModelCategory>) || {},
      modelDisplayNames: (data.modelDisplayNames as Record<string, string>) || {},
      discoveredModelsRemoved: Array.isArray(data.discoveredModelsRemoved) ? (data.discoveredModelsRemoved as string[]) : [],
    });
  }

  function flash(msg: string, isError = false) {
    if (isError) {
      setError(msg);
      setMessage('');
    } else {
      setMessage(msg);
      setError('');
    }
  }

  /**
   * 所有写操作的唯一出口：只发「用户明确操作」产生的增量 PUT，只带改动过的字段。
   * 页面没有任何 effect 会自动保存——打开页面 / 切换路由都不会改写接入点与模型清单。
   */
  async function saveSettings(payload: Record<string, unknown>, successMsg: string, busyKey = ''): Promise<boolean> {
    setSaving(true);
    setSavingKey(busyKey);
    try {
      const res = await fetch('/api/model-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || '保存失败');
      applySettings(data);
      flash(successMsg);
      return true;
    } catch (err) {
      flash(err instanceof Error ? err.message : '保存失败', true);
      return false;
    } finally {
      setSaving(false);
      setSavingKey('');
    }
  }

  async function testModelCall(item: ModelRow) {
    const key = `${item.endpointId}:${item.id}`;
    setCallTests((prev) => ({ ...prev, [key]: { loading: true } }));
    try {
      const response = await fetch('/api/model-settings/test-call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpointId: item.endpointId, model: item.id }),
      });
      const data = await response.json().catch(() => ({}));
      setCallTests((prev) => ({
        ...prev,
        [key]: response.ok && data.ok
          ? { ok: true, latencyMs: Number(data.latencyMs) || 0 }
          : { ok: false, error: String(data.error || '模型调用失败') },
      }));
    } catch (error) {
      setCallTests((prev) => ({ ...prev, [key]: { ok: false, error: error instanceof Error ? error.message : '请求失败' } }));
    }
  }

  function updateEndpointEdit(id: string, patch: Partial<EndpointEdit>) {
    editRevisionRef.current[id] = endpointRevision(id) + 1;
    setTestCounts((prev) => { const next = { ...prev }; delete next[id]; return next; });
    setEndpointEdits((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }

  // ── 接入点操作 ──

  async function addEndpoint() {
    const baseUrl = newEpUrl.trim();
    if (!baseUrl) {
      flash('请填写 API 地址', true);
      return;
    }
    const patch: Record<string, unknown> = { baseUrl };
    if (newEpName.trim()) patch.name = newEpName.trim();
    if (newEpKey.trim()) patch.apiKey = newEpKey.trim();
    const ok = await saveSettings({ apiEndpoints: [patch] }, '已添加 API 接入点', 'new');
    if (ok) {
      setNewEpName('');
      setNewEpUrl('');
      setNewEpKey('');
      await loadModels(true);
    }
  }

  async function saveEndpoint(id: string) {
    const edit = endpointEdits[id];
    const saved = settings?.apiEndpoints.find((ep) => ep.id === id);
    if (!edit || !saved) return;
    // 增量：只提交改动过的字段。Key 只有用户输入了新值才提交（浏览器只拿到脱敏值，无法也不必回传）
    const patch: Record<string, unknown> = { id };
    if (edit.name.trim() !== saved.name) patch.name = edit.name.trim();
    if (edit.baseUrl.trim() !== saved.baseUrl) patch.baseUrl = edit.baseUrl.trim();
    if (edit.rateLimitTier !== saved.rateLimitTier) patch.rateLimitTier = edit.rateLimitTier;
    if (edit.apiKey.trim()) patch.apiKey = edit.apiKey.trim();
    if (Object.keys(patch).length === 1) {
      flash('没有改动需要保存');
      return;
    }
    const ok = await saveSettings({ apiEndpoints: [patch] }, `已保存接入点「${saved.name}」`, `save:${id}`);
    if (ok) {
      updateEndpointEdit(id, { apiKey: '' });
      if (patch.baseUrl !== undefined || patch.apiKey !== undefined) await loadModels(true);
    }
  }

  async function clearEndpointKey(id: string) {
    const ok = await saveSettings({ apiEndpoints: [{ id, apiKey: '' }] }, '已清除该接入点的 API Key', `clear:${id}`);
    if (ok) updateEndpointEdit(id, { apiKey: '' });
  }

  async function removeEndpoint(id: string) {
    const saved = settings?.apiEndpoints.find((ep) => ep.id === id);
    if (!saved) return;
    const modelCount = models.filter((m) => m.endpointId === id).length;
    const warn = modelCount > 0 ? `该接入点下的 ${modelCount} 个模型将无法再被调用。` : '';
    if (!window.confirm(`确定删除 API 接入点「${saved.name}」吗？${warn}`)) return;
    const ok = await saveSettings({ apiEndpointsRemove: [id] }, `已删除接入点「${saved.name}」`, `del:${id}`);
    if (ok) await loadModels(true);
  }

  async function setDefaultEndpoint(id: string) {
    const ok = await saveSettings({ apiEndpoints: [{ id, isDefault: true }] }, '已设为默认 API 接入点', `default:${id}`);
    if (ok) await loadModels(true);
  }

  async function testEndpoint(id: string) {
    // 行内编辑中的值优先（可测未保存的地址 / Key）；未填则服务端用已保存的值
    const edit = endpointEdits[id];
    const body: Record<string, unknown> = { endpointId: id };
    if (edit?.baseUrl.trim()) body.baseUrl = edit.baseUrl.trim();
    if (edit?.apiKey.trim()) body.apiKey = edit.apiKey.trim();
    const saved = settings?.apiEndpoints.find((ep) => ep.id === id);
    const hasUnsavedConnection = Boolean(edit && (edit.baseUrl.trim() !== saved?.baseUrl || edit.apiKey.trim()));
    const revision = endpointRevision(id);
    const url = endpointUrl(id);
    setTestCounts((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setTestingKey(id);
    flash(`正在测试接入点「${edit?.name || id}」的连接…`);
    try {
      const res = await fetch('/api/model-settings/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (data.ok) {
        if (typeof data.count === 'number' && !hasUnsavedConnection && endpointRevision(id) === revision && endpointUrl(id) === url) {
          setTestCounts((prev) => ({ ...prev, [id]: { count: data.count, revision, url } }));
          await loadModels(true);
        }
        flash(
          data.warning
            ? `连接成功：${data.warning}${hasUnsavedConnection ? '；这是未保存配置的临时结果，未计入当前模型列表' : ''}`
            : `连接成功：接口可达，当前可列出 ${data.count} 个模型${hasUnsavedConnection ? '（未保存配置的临时结果，未计入当前模型列表）' : ''}`
        );
      } else {
        flash(data.error || '连接失败', true);
      }
    } catch (err) {
      flash(err instanceof Error ? err.message : '连接失败', true);
    } finally {
      setTestingKey('');
    }
  }

  // ── 模型操作 ──

  /** 手动模型所在的接入点（清单里列出了它的那个） */
  const manualOwnerOf = (modelId: string): Endpoint | undefined =>
    settings?.apiEndpoints.find((ep) => ep.models.some((m) => m.id === modelId));

  /** 把某接入点的手动清单整包提交（服务端语义：models 传了 = 整包替换该接入点的清单） */
  async function saveEndpointModels(
    endpoint: Endpoint,
    nextModels: Array<{ id: string; name?: string }>,
    successMsg: string,
    busyKey: string
  ) {
    const ok = await saveSettings({ apiEndpoints: [{ id: endpoint.id, models: nextModels }] }, successMsg, busyKey);
    if (ok) await loadModels(true);
    return ok;
  }

  async function addManualModel() {
    const id = newModelId.trim();
    const endpointId = newModelEndpoint || settings?.defaultEndpointId || '';
    if (!id) {
      flash('请填写模型 ID', true);
      return;
    }
    const endpoint = settings?.apiEndpoints.find((ep) => ep.id === endpointId);
    if (!endpoint) {
      flash('请选择所属 API', true);
      return;
    }
    if (endpoint.models.some((m) => m.id === id)) {
      flash(`「${endpoint.name}」下已存在模型：${id}`, true);
      return;
    }
    const entry: { id: string; name?: string } = { id };
    if (newModelName.trim()) entry.name = newModelName.trim();
    const ok = await saveEndpointModels(
      endpoint,
      [...endpoint.models, entry],
      `已在「${endpoint.name}」下添加模型 ${id}`,
      'add-model'
    );
    if (ok) {
      setNewModelId('');
      setNewModelName('');
    }
  }

  function startEditName(modelId: string) {
    const owner = manualOwnerOf(modelId);
    const draft = owner?.models.find((m) => m.id === modelId)?.name || settings?.modelDisplayNames[modelId] || '';
    setNameDraft(draft);
    setEditingNameId(modelId);
  }

  async function saveModelName(modelId: string) {
    const draft = nameDraft.trim();
    const owner = manualOwnerOf(modelId);
    if (owner) {
      // 手动模型：展示名存接入点的手动清单（原有路径）
      const next = owner.models.map((m) => (m.id === modelId ? (draft ? { id: modelId, name: draft } : { id: modelId }) : m));
      const ok = await saveEndpointModels(
        owner,
        next,
        draft ? `已将 ${modelId} 的展示名改为「${draft}」` : `已清除 ${modelId} 的展示名`,
        `name:${modelId}`
      );
      if (ok) setEditingNameId(null);
      return;
    }
    // 自动发现模型：不进手动清单（不影响路由归属），展示名存全局覆盖表
    const payload: Record<string, unknown> = draft
      ? { modelDisplayNames: { [modelId]: draft } }
      : { modelDisplayNamesUnset: [modelId] };
    const ok = await saveSettings(
      payload,
      draft ? `已将 ${modelId} 的展示名改为「${draft}」` : `已清除 ${modelId} 的展示名`,
      `name:${modelId}`
    );
    if (ok) {
      await loadModels(true);
      setEditingNameId(null);
    }
  }

  async function moveModel(modelId: string, targetEndpointId: string) {
    setMovingId(null);
    const owner = manualOwnerOf(modelId);
    const target = settings?.apiEndpoints.find((ep) => ep.id === targetEndpointId);
    if (!target || target.id === owner?.id) return;
    const entry = owner?.models.find((m) => m.id === modelId) ?? { id: modelId };
    // 两个接入点在一次 PUT 里提交，服务端事务内合并：从原接入点摘掉、加到目标接入点。
    // 自动发现的模型没有「原接入点清单」，只是把它加入目标接入点的手动清单（手动清单优先于地址前缀 / 默认兜底）
    const patches: Array<Record<string, unknown>> = [{ id: target.id, models: [...target.models, entry] }];
    if (owner) patches.push({ id: owner.id, models: owner.models.filter((m) => m.id !== modelId) });
    const ok = await saveSettings({ apiEndpoints: patches }, `已将 ${modelId} 归入「${target.name}」`, `move:${modelId}`);
    if (ok) await loadModels(true);
  }

  async function removeManualModel(modelId: string) {
    const owner = manualOwnerOf(modelId);
    if (!owner) return;
    const ok = await saveEndpointModels(
      owner,
      owner.models.filter((m) => m.id !== modelId),
      `已从「${owner.name}」移除手动模型 ${modelId}`,
      `rm-model:${modelId}`
    );
    if (!ok) return;
    // 该接入点的 /models 也返回了它 → 移出清单后它仍会作为「自动发现」出现，仅失去手动展示名
    if (models.some((m) => m.id === modelId && m.endpointId === owner.id && m.source === 'discovered')) {
      flash(`已移除手动记录；${modelId} 仍会被「${owner.name}」自动发现，所以还在列表里（展示名恢复为自动推断）`);
    }
  }

  /**
   * 移除自动发现模型：存进持久化排除清单（discoveredModelsRemoved）——
   * 自动发现模型是读取时从网关聚合的，不落库，不加排除清单的话下次拉取又会回来。
   * 只影响自动发现路径；手动清单里的同名模型不受影响。移除后可在表格下方的「已移除」区恢复。
   */
  async function removeDiscoveredModel(modelId: string) {
    const ok = await saveSettings(
      { discoveredModelsRemoved: { [modelId]: true } },
      `已移除自动发现模型 ${modelId}（接入点仍会返回它，但不再出现在列表和模型下拉中）`,
      `rm-model:${modelId}`
    );
    if (ok) await loadModels(true);
  }

  /** 统一移除入口：手动模型走原路径（清手动清单），自动发现模型走排除清单 */
  function removeModel(item: ModelRow) {
    if (manualOwnerOf(item.id)) {
      return removeManualModel(item.id);
    }
    return removeDiscoveredModel(item.id);
  }

  /** 恢复已移除的自动发现模型：从排除清单摘掉，重新参与自动发现 */
  async function restoreRemovedModel(modelId: string) {
    const ok = await saveSettings(
      { discoveredModelsRemovedUnset: [modelId] },
      `已恢复自动发现模型 ${modelId}`,
      `restore-model:${modelId}`
    );
    if (ok) await loadModels(true);
  }

  async function setModelCategory(id: string, category: ModelCategory) {
    // 分类为合并语义：只提交当前这一条；both = 取消分类（从 map 中移除该 key）
    const payload: Record<string, unknown> =
      category === 'both' ? { modelCategoriesUnset: [id] } : { modelCategories: { [id]: category } };
    const ok = await saveSettings(payload, `已将 ${id} 归类为「${CATEGORY_LABEL[category]}」`, `cat:${id}`);
    if (ok) await loadModels(true);
  }

  async function toggleDisabled(id: string) {
    const current = settings?.disabledModels || [];
    const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
    const ok = await saveSettings(
      { disabledModels: next },
      next.includes(id) ? `已隐藏模型 ${id}` : `已启用模型 ${id}`,
      `hide:${id}`
    );
    if (ok) await loadModels(true);
  }

  async function enableAllModels() {
    const ok = await saveSettings({ disabledModels: [] }, '已恢复全部隐藏模型', 'enable-all');
    if (ok) await loadModels(true);
  }

  // ── 派生数据（只读） ──

  const endpoints = settings?.apiEndpoints || [];
  const disabledSet = new Set(settings?.disabledModels || []);
  const categoryOf = (id: string): ModelCategory => settings?.modelCategories?.[id] || 'both';
  const endpointName = (id: string): string => endpoints.find((ep) => ep.id === id)?.name ?? id;
  const errorByEndpoint = new Map(endpointErrors.map((item) => [item.endpointId, item.error]));
  const duplicateEndpointIds = new Set(
    endpoints.map((ep) => normalizeBaseUrl(ep.baseUrl)).filter((url, index, all) => all.indexOf(url) !== index)
  );
  const canEdit = isAdmin && !saving;

  // 各接入点自动发现的模型数（某接入点拉取失败时显示错误，而不是误导性的 0）
  const discoveredCount = (endpointId: string): number =>
    models.filter((m) => m.endpointId === endpointId && m.source === 'discovered').length;

  // 展示列表 = 接口返回的模型 + 手动清单里有但列表没有的 ID（接口失败时兜底，保证仍能编辑 / 移除）
  const modelIds = new Set(models.map((item) => item.id));
  const manualOnlyRows: ModelRow[] = endpoints.flatMap((ep) =>
    ep.models
      .filter((m) => !modelIds.has(m.id))
      .map((m) => ({ id: m.id, name: m.name || m.id, endpointId: ep.id, source: 'manual' as const }))
  );
  const displayModels = [...models, ...manualOnlyRows];

  // 各接入点已连通的模型数（自动发现 ∪ 手动清单；GET /models 拉取失败时状态列显示「连接失败」）
  const connectedCount = (endpointId: string): number =>
    displayModels.filter((m) => m.endpointId === endpointId).length;

  // 两步评测分组：生成模型（第一步跑 Case）/ 测试模型（第二步评审）。both 同时出现在两组。
  const generatorModels = displayModels.filter((item) => categoryAllows(categoryOf(item.id), 'generator'));
  const evalModels = displayModels.filter((item) => categoryAllows(categoryOf(item.id), 'eval'));

  function renderModelTable(rows: ModelRow[]) {
    return (
      <div className="thin-scrollbar overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs font-bold uppercase tracking-wide text-slate-400">
              <th className="px-3 py-2.5">模型 ID</th>
              <th className="px-3 py-2.5">展示名</th>
              <th className="px-3 py-2.5">所属 API</th>
              <th className="px-3 py-2.5">来源</th>
              <th className="px-3 py-2.5">分类</th>
              <th className="px-3 py-2.5">状态</th>
              <th className="px-3 py-2.5 text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((item) => {
              const hidden = disabledSet.has(item.id);
              const category = categoryOf(item.id);
              const owner = manualOwnerOf(item.id);
              const isManual = item.source === 'manual';
              const editingName = editingNameId === item.id;
              const endpointFailed = errorByEndpoint.has(item.endpointId);
              const expired = !isManual && expiredModels.has(`${item.endpointId}:${item.id}`) && !endpointFailed;
              return (
                <tr key={item.id} className={`border-b border-slate-100 ${hidden || expired ? 'opacity-50' : ''}`}>
                  <td className="px-3 py-2.5 font-mono text-xs font-semibold text-slate-800">{item.id}</td>

                  {/* 展示名：手动 / 自动发现模型都可改（自动发现模型的改名存全局覆盖表，不影响归属） */}
                  <td className="px-3 py-2.5">
                    {editingName ? (
                      <div className="flex items-center gap-1">
                        <input
                          autoFocus
                          type="text"
                          value={nameDraft}
                          onChange={(e) => setNameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') saveModelName(item.id);
                            if (e.key === 'Escape') setEditingNameId(null);
                          }}
                          placeholder="留空自动推断"
                          className={inlineInputCls}
                        />
                        <button
                          onClick={() => saveModelName(item.id)}
                          disabled={!canEdit}
                          className="rounded-lg bg-blue-600 p-1.5 text-white transition hover:bg-blue-700 disabled:opacity-50"
                          title="保存展示名"
                        >
                          {savingKey === `name:${item.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          onClick={() => setEditingNameId(null)}
                          disabled={!canEdit}
                          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100"
                          title="取消"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <span>{item.name}</span>
                        <button
                          onClick={() => startEditName(item.id)}
                          disabled={!canEdit}
                          className="rounded p-1 text-slate-300 transition hover:bg-slate-100 hover:text-slate-500 disabled:opacity-50"
                          title="修改展示名"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </td>

                  {/* 所属 API：行内可改 = 把模型加入目标接入点的手动清单 */}
                  <td className="px-3 py-2.5">
                    {movingId === item.id ? (
                      <Select
                        value={item.endpointId}
                        onChange={(v) => moveModel(item.id, v)}
                        options={endpoints.map((ep) => ({
                          value: ep.id,
                          label: ep.name + (ep.isDefault ? '（默认）' : ''),
                        }))}
                        size="sm"
                        className="w-44"
                      />
                    ) : (
                      <div className="flex items-center gap-1.5">
                        <span className={endpointFailed ? 'font-semibold text-rose-600' : ''} title={errorByEndpoint.get(item.endpointId)}>
                          {endpointName(item.endpointId)}
                        </span>
                        <button
                          onClick={() => setMovingId(item.id)}
                          disabled={!canEdit || endpoints.length < 2}
                          className="rounded p-1 text-slate-300 transition hover:bg-slate-100 hover:text-slate-500 disabled:opacity-50"
                          title={endpoints.length < 2 ? '只有一个接入点' : '改归属到其它接入点'}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </td>

                  <td className="px-3 py-2.5">
                    <span
                      className={`inline-flex rounded-md px-2 py-0.5 text-xs font-bold ${
                        isManual ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-200' : 'bg-slate-100 text-slate-600 ring-1 ring-slate-200'
                      }`}
                    >
                      {isManual ? '手动添加' : '自动发现'}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    <Select
                      value={category}
                      onChange={(v) => setModelCategory(item.id, v as ModelCategory)}
                      disabled={!canEdit}
                      size="sm"
                      className="w-28"
                      title="该模型出现在哪些步骤的模型下拉中"
                      options={MODEL_CATEGORY_OPTIONS}
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`inline-flex rounded-md px-2 py-0.5 text-xs font-bold ${
                        expired
                          ? 'bg-slate-100 text-slate-500 ring-1 ring-slate-300'
                          : hidden
                            ? 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
                            : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                      }`}
                      title={expired ? '自动发现接口已不再提供该模型' : hidden ? '模型仍可用，仅从下拉列表隐藏' : '模型可正常使用'}
                    >
                      {expired ? '已失效' : hidden ? '已隐藏' : '启用中'}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <div className="inline-flex items-center justify-end gap-1.5">
                      {(() => {
                        const callTest = callTests[`${item.endpointId}:${item.id}`];
                        return (
                          <>
                          <button
                            onClick={() => testModelCall(item)}
                            disabled={callTest?.loading}
                            className={smallBtnCls}
                            title="实际调用该模型发送最小测试请求"
                          >
                            {callTest?.loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plug className="h-3.5 w-3.5" />}
                            {callTest?.loading ? '测试中' : callTest?.ok ? `成功 · ${callTest.latencyMs}ms` : '测试调用'}
                          </button>
                          {callTest && !callTest.loading && !callTest.ok && callTest.error && (
                            <span className="max-w-40 truncate text-xs text-rose-600" title={callTest.error}>{callTest.error}</span>
                          )}
                          </>
                        );
                      })()}
                      <button
                        onClick={() => removeModel(item)}
                        disabled={!canEdit}
                        className={smallBtnCls}
                        title={owner ? '从手动清单移除（不会影响接入点本身）' : '移除自动发现模型（持久化排除，不再出现在列表中；可恢复）'}
                      >
                        {savingKey === `rm-model:${item.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                        移除
                      </button>
                      <button
                        onClick={() => toggleDisabled(item.id)}
                        disabled={!canEdit}
                        className={smallBtnCls}
                        title={hidden ? '恢复到各步骤的模型下拉' : '从所有模型下拉中隐藏（不影响历史运行记录）'}
                      >
                        {hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                        {hidden ? '启用' : '隐藏'}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <main className="flex min-h-screen bg-slate-100 text-slate-950">
      <AppSidebar />
      <section className="min-w-0 flex-1">
        <header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-700">
                <Cpu className="h-4 w-4" />Model Configuration
              </div>
              <h1 className="text-2xl font-bold tracking-tight">模型配置</h1>
              <p className="mt-1 text-sm text-slate-500">
                先配置 API 接入点（地址 + Key），模型会自动挂在对应的接入点下；网关未列出的模型可以手动添加。保存后立即生效。
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => loadModels(true)}
                disabled={modelsLoading || saving}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
              >
                {modelsLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
                刷新模型列表
              </button>
            </div>
          </div>
        </header>

        <div className="space-y-5 px-5 py-5 md:px-8">
          {message && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-700">
              {message}
            </div>
          )}
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
              {error}
            </div>
          )}
          {!isAdmin && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-bold text-amber-700">
              当前账号不是管理员，只能查看，无法修改模型配置。
            </div>
          )}

          {/* ── API 接入点 ── */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-3">
              <h2 className="font-bold">API 接入点</h2>
              <p className="mt-0.5 text-xs text-slate-400">
                一个接入点 = 一个 API 地址 + 一把 Key，下面可以挂多个模型。系统会自动读取每个接入点的模型列表（GET /models），
                不支持该接口的网关可在下方「模型列表」里手动添加。
                带 <Star className="inline h-3 w-3 text-amber-500" /> 的是默认接入点：无法判断归属的模型都走它。
              </p>
            </div>

            {/* 新增接入点 */}
            <div className="mb-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-4">
              <div className="mb-2 text-xs font-bold text-slate-500">添加 API 接入点</div>
              <div className="flex flex-wrap items-end gap-2">
                <label className="block min-w-[140px] flex-1">
                  <span className="mb-1.5 block text-xs font-bold text-slate-500">名称（可选）</span>
                  <input
                    type="text"
                    value={newEpName}
                    onChange={(e) => setNewEpName(e.target.value)}
                    disabled={!canEdit}
                    placeholder="留空按地址自动命名"
                    className={inputCls}
                  />
                </label>
                <label className="block min-w-[240px] flex-[2]">
                  <span className="mb-1.5 block text-xs font-bold text-slate-500">API 地址（必填）</span>
                  <input
                    type="text"
                    value={newEpUrl}
                    onChange={(e) => setNewEpUrl(e.target.value)}
                    disabled={!canEdit}
                    placeholder="https://model.zhenguanyu.com/v1"
                    className={`${inputCls} font-mono`}
                  />
                </label>
                <label className="block min-w-[200px] flex-1">
                  <span className="mb-1.5 block text-xs font-bold text-slate-500">API Key</span>
                  <div className="relative">
                    <input
                      type={showNewKey ? 'text' : 'password'}
                      value={newEpKey}
                      onChange={(e) => setNewEpKey(e.target.value)}
                      disabled={!canEdit}
                      placeholder="留空 = 不带 Key 调用（内部网关可留空）"
                      className={`${inputCls} pr-10 font-mono`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewKey((v) => !v)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                      title={showNewKey ? '隐藏' : '显示'}
                    >
                      {showNewKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </label>
                <button
                  onClick={addEndpoint}
                  disabled={!canEdit}
                  className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-blue-700 disabled:opacity-60"
                >
                  {savingKey === 'new' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                  添加
                </button>
              </div>
              <p className="mt-2 text-[11px] text-slate-400">
                地址可省略 /v1 后缀（自动补全），也可直接填完整端点（…/chat/completions）。API Key 可留空——内部模型（nlp.zhenguanyu.com）仅凭地址即可调用，留空时请求不带鉴权头；Key 只保存在服务端数据库，不会下发到浏览器。
              </p>
            </div>

            {/* 接入点列表 */}
            {endpoints.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-sm text-slate-500">
                暂无 API 接入点，请在上方添加。
              </div>
            ) : (
              <div className="thin-scrollbar overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-bold uppercase tracking-wide text-slate-400">
                      <th className="px-3 py-2.5">名称</th>
                      <th className="px-3 py-2.5">API 地址</th>
                      <th className="px-3 py-2.5">API Key</th>
                      <th className="px-3 py-2.5">限流档位</th>
                      <th className="px-3 py-2.5">状态</th>
                      <th className="px-3 py-2.5 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {endpoints.map((ep) => {
                      const edit = endpointEdits[ep.id] || { name: ep.name, baseUrl: ep.baseUrl, apiKey: '', rateLimitTier: ep.rateLimitTier };
                      const fetchError = errorByEndpoint.get(ep.id);
                      const dirty =
                        edit.name.trim() !== ep.name ||
                        edit.baseUrl.trim() !== ep.baseUrl ||
                        edit.rateLimitTier !== ep.rateLimitTier ||
                        edit.apiKey.trim() !== '';
                      return (
                        <tr key={ep.id} className="border-b border-slate-100 align-top">
                          <td className="px-3 py-2.5">
                            <input
                              type="text"
                              value={edit.name}
                              onChange={(e) => updateEndpointEdit(ep.id, { name: e.target.value })}
                              disabled={!canEdit}
                              placeholder="留空按地址自动命名"
                              className={`${inlineInputCls} min-w-[150px]`}
                            />
                            {ep.isDefault && (
                              <span className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700 ring-1 ring-amber-200">
                                <Star className="h-3 w-3" />默认
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <input
                              type="text"
                              value={edit.baseUrl}
                              onChange={(e) => updateEndpointEdit(ep.id, { baseUrl: e.target.value })}
                              disabled={!canEdit}
                              className={`${inlineInputCls} min-w-[280px] font-mono`}
                            />
                            <span className="mt-1 block text-[11px] text-slate-400">
                              {duplicateEndpointIds.has(normalizeBaseUrl(ep.baseUrl)) && (
                                <span className="mb-1 block font-semibold text-amber-600">重复 API 地址：模型发现可能重复，请保留一个接入点</span>
                              )}
                              {fetchError ? (
                                <span className="inline-flex items-center gap-1 font-semibold text-rose-600">
                                  <AlertTriangle className="h-3 w-3" />
                                  模型列表读取失败
                                </span>
                              ) : (
                                <>
                                  自动发现 {discoveredCount(ep.id)} 个 · 手动 {ep.models.length} 个
                                </>
                              )}
                            </span>
                          </td>
                          <td className="px-3 py-2.5">
                            <input
                              type="password"
                              value={edit.apiKey}
                              onChange={(e) => updateEndpointEdit(ep.id, { apiKey: e.target.value })}
                              disabled={!canEdit}
                              placeholder={
                                ep.hasKey
                                  ? `已保存 ${ep.apiKeyMasked}（留空不变）`
                                  : settings?.defaultKeyFromEnv && ep.isDefault
                                    ? '使用环境变量 Key（MODEL_API_KEY）'
                                    : '可留空（内部网关仅凭地址调用）'
                              }
                              className={`${inlineInputCls} min-w-[220px] font-mono`}
                            />
                            {ep.hasKey && (
                              <button
                                onClick={() => clearEndpointKey(ep.id)}
                                disabled={!canEdit}
                                className="mt-1 rounded text-[11px] font-bold text-slate-400 transition hover:text-rose-600 disabled:opacity-50"
                                title="清除已保存的 Key"
                              >
                                清除 Key
                              </button>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <Select
                              value={edit.rateLimitTier}
                              onChange={(v) => updateEndpointEdit(ep.id, { rateLimitTier: v as RateLimitTier })}
                              disabled={!canEdit}
                              size="sm"
                              className="w-24"
                              title={`该接入点的调用限流档位。${TIER_LABEL[edit.rateLimitTier]}`}
                              options={TIER_OPTIONS}
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            {fetchError ? (
                              <span
                                className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700 ring-1 ring-rose-200"
                                title={fetchError}
                              >
                                <AlertTriangle className="h-3.5 w-3.5" />
                                连接失败
                              </span>
                            ) : (
                              <span
                                className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700 ring-1 ring-emerald-200"
                                title="仅统计最近一次接口测试返回的模型数量，不代表模型实际调用成功"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {testCounts[ep.id] && testCounts[ep.id].revision === endpointRevision(ep.id) && testCounts[ep.id].url === endpointUrl(ep.id)
                                  ? `接口返回 ${testCounts[ep.id].count} 个模型`
                                  : '待测试接口'}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                              <button
                                onClick={() => testEndpoint(ep.id)}
                                disabled={!isAdmin || Boolean(testingKey)}
                                className={smallBtnCls}
                                title="获取接口模型列表并统计返回数量，不执行模型调用（无需先保存）"
                              >
                                {testingKey === ep.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plug className="h-3.5 w-3.5" />}
                                测试接口
                              </button>
                              <button
                                onClick={() => saveEndpoint(ep.id)}
                                disabled={!canEdit || !dirty}
                                className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2 py-1.5 text-xs font-bold text-white transition hover:bg-blue-700 disabled:opacity-50"
                                title={dirty ? '保存改动' : '没有改动'}
                              >
                                {savingKey === `save:${ep.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                                保存
                              </button>
                              {!ep.isDefault && (
                                <>
                                  <button
                                    onClick={() => setDefaultEndpoint(ep.id)}
                                    disabled={!canEdit}
                                    className={smallBtnCls}
                                    title="设为默认接入点：无法判断归属的模型都走它"
                                  >
                                    <Star className="h-3.5 w-3.5" />
                                    设为默认
                                  </button>
                                  <button
                                    onClick={() => removeEndpoint(ep.id)}
                                    disabled={!canEdit}
                                    className={`${smallBtnCls} hover:bg-rose-50 hover:text-rose-600`}
                                    title="删除该接入点及其手动模型清单"
                                  >
                                    {savingKey === `del:${ep.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                                    删除
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* 接入点拉取错误明细 */}
            {endpointErrors.length > 0 && (
              <div className="mt-3 space-y-1.5 rounded-xl border border-rose-200 bg-rose-50 p-3">
                {endpointErrors.map((item) => (
                  <div key={item.endpointId} className="text-xs text-rose-700">
                    <span className="font-bold">「{item.endpointName}」</span>读取模型列表失败：{item.error}
                    {/模型列表接口 (404|405|501)\b/.test(item.error) && '（该网关可能不支持 /models，请在下方手动添加模型）'}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ── 模型列表 ── */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0 flex-1">
                <h2 className="font-bold">模型列表</h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  所有接入点的模型汇总：自动发现（接入点 GET /models 返回的）与手动添加的取并集。分类决定模型出现在哪一步的下拉里；
                  隐藏后不出现在任何下拉中，可随时恢复。
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {disabledSet.size > 0 && (
                  <button
                    onClick={enableAllModels}
                    disabled={!canEdit}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
                  >
                    全部启用
                  </button>
                )}
                <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-bold text-slate-600">
                  {displayModels.length} 个模型{disabledSet.size > 0 ? ` · 隐藏 ${disabledSet.size}` : ''}
                </span>
              </div>
            </div>

            {/* 手动添加模型 */}
            <div className="mb-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-4">
              <div className="mb-2 text-xs font-bold text-slate-500">手动添加模型（网关未列出、或不支持 /models 的接入点）</div>
              <div className="flex flex-wrap items-end gap-2">
                <label className="block min-w-[200px] flex-1">
                  <span className="mb-1.5 block text-xs font-bold text-slate-500">模型 ID（必填）</span>
                  <input
                    type="text"
                    value={newModelId}
                    onChange={(e) => setNewModelId(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') addManualModel();
                    }}
                    disabled={!canEdit || endpoints.length === 0}
                    placeholder="如 ai-call"
                    className={`${inputCls} font-mono`}
                  />
                </label>
                <label className="block min-w-[160px] flex-1">
                  <span className="mb-1.5 block text-xs font-bold text-slate-500">展示名（可选）</span>
                  <input
                    type="text"
                    value={newModelName}
                    onChange={(e) => setNewModelName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') addManualModel();
                    }}
                    disabled={!canEdit || endpoints.length === 0}
                    placeholder="留空自动推断"
                    className={inputCls}
                  />
                </label>
                <label className="block min-w-[180px]">
                  <span className="mb-1.5 block text-xs font-bold text-slate-500">所属 API</span>
                  <Select
                    value={newModelEndpoint || settings?.defaultEndpointId || ''}
                    onChange={(v) => setNewModelEndpoint(v)}
                    disabled={!canEdit || endpoints.length === 0}
                    className="w-48"
                    options={endpoints.map((ep) => ({ value: ep.id, label: ep.name + (ep.isDefault ? '（默认）' : '') }))}
                  />
                </label>
                <button
                  onClick={addManualModel}
                  disabled={!canEdit || endpoints.length === 0}
                  className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-blue-700 disabled:opacity-60"
                >
                  {savingKey === 'add-model' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                  添加
                </button>
              </div>
              <p className="mt-2 text-[11px] text-slate-400">
                模型 ID 需与调用该网关时的 <code className="rounded bg-slate-100 px-1">model</code> 参数一致。
              </p>
            </div>

            {modelsError && (
              <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
                {modelsError}
              </div>
            )}

            {modelsLoading ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50 p-8 text-sm font-semibold text-slate-500">
                <Loader2 className="h-4 w-4 animate-spin" />加载模型列表…
              </div>
            ) : displayModels.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-500">
                暂无可用模型。请检查 API 接入点的地址与 Key，或在上方手动添加模型。
              </div>
            ) : (
              <div className="space-y-5">
                {/* 生成模型（第一步） */}
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/40">
                  <div className="flex items-center justify-between gap-3 border-b border-emerald-200 px-4 py-3">
                    <div>
                      <h3 className="text-sm font-bold text-emerald-800">生成模型（第一步 · 跑 Case）</h3>
                      <p className="mt-0.5 text-xs text-emerald-700/70">工作台「生成模型配置」下拉只显示本组模型，用于对 Case 产出回答。</p>
                    </div>
                    <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-700">{generatorModels.length} 个</span>
                  </div>
                  <div className="p-3">
                    {generatorModels.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-emerald-200 bg-white p-6 text-center text-sm text-emerald-700">
                        暂无生成模型。可在「测试模型」组里把模型分类改为「仅生成」或「生成+测试」。
                      </div>
                    ) : (
                      renderModelTable(generatorModels)
                    )}
                  </div>
                </div>

                {/* 测试模型（第二步） */}
                <div className="rounded-xl border border-blue-200 bg-blue-50/40">
                  <div className="flex items-center justify-between gap-3 border-b border-blue-200 px-4 py-3">
                    <div>
                      <h3 className="text-sm font-bold text-blue-800">测试模型（第二步 · 评审输出）</h3>
                      <p className="mt-0.5 text-xs text-blue-700/70">工作台「评测模型配置」只显示本组模型，结合 Prompt 评审第一步的输出结果。</p>
                    </div>
                    <span className="rounded-full bg-blue-100 px-3 py-1 text-xs font-bold text-blue-700">{evalModels.length} 个</span>
                  </div>
                  <div className="p-3">
                    {evalModels.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-blue-200 bg-white p-6 text-center text-sm text-blue-700">
                        暂无测试模型。可在「生成模型」组里把模型分类改为「仅测试」或「生成+测试」。
                      </div>
                    ) : (
                      renderModelTable(evalModels)
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* 已移除的自动发现模型：恢复入口（排除清单持久化，不在这里手动加回的话永远不出现） */}
            {(settings?.discoveredModelsRemoved.length ?? 0) > 0 && (
              <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 p-4">
                <div className="mb-2.5 text-xs font-bold text-slate-500">
                  已移除的自动发现模型（接入点仍会返回它们，但不再出现在列表和各步骤的模型下拉中）
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {settings!.discoveredModelsRemoved.map((id) => (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-600"
                    >
                      <span className="font-mono text-[11px]">{id}</span>
                      <button
                        onClick={() => restoreRemovedModel(id)}
                        disabled={!canEdit}
                        className="rounded p-0.5 text-blue-600 transition-colors hover:bg-blue-50 disabled:opacity-50"
                        title="恢复该模型（重新参与自动发现）"
                      >
                        {savingKey === `restore-model:${id}` ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Eye className="h-3 w-3" />
                        )}
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
