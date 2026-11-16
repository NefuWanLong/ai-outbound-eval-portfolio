'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  Loader2,
  Plug,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  XCircle,
} from 'lucide-react';
import { AppSidebar } from '@/components/AppSidebar';
import { useCurrentUser } from '@/lib/use-current-user';

type CustomModel = { id: string; name?: string };

type ModelCategory = 'generator' | 'eval' | 'both';

const CATEGORY_LABEL: Record<ModelCategory, string> = {
  generator: '仅生成',
  eval: '仅测试',
  both: '生成+测试',
};

/** 与 lib/model-gateway 的 categoryAllows 保持一致（client 端不引入 db 依赖，本地实现） */
function categoryAllows(category: ModelCategory, role: 'generator' | 'eval'): boolean {
  return category === 'both' || category === role;
}

type Settings = {
  baseUrl: string;
  keyMasked: string;
  hasKey: boolean;
  keySource: 'db' | 'env' | 'none';
  customModels: CustomModel[];
  disabledModels: string[];
  modelCategories: Record<string, ModelCategory>;
};

type ModelRow = {
  id: string;
  name: string;
  ownedBy?: string;
  category?: ModelCategory;
};

const KEY_SOURCE_LABEL: Record<Settings['keySource'], string> = {
  db: '使用已保存的 Key',
  env: '使用环境变量 Key（MODEL_API_KEY）',
  none: '未配置 Key',
};

export default function ModelsConfigPage() {
  const { isAdmin } = useCurrentUser();

  const [settings, setSettings] = useState<Settings | null>(null);
  const [baseUrlInput, setBaseUrlInput] = useState('');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);

  const [models, setModels] = useState<ModelRow[]>([]);
  const [modelsError, setModelsError] = useState('');
  const [modelsLoading, setModelsLoading] = useState(true);

  const [customId, setCustomId] = useState('');
  const [customName, setCustomName] = useState('');
  const [customCategory, setCustomCategory] = useState<ModelCategory>('both');
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkText, setBulkText] = useState('');

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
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
      setSettings(data);
      setBaseUrlInput(data.baseUrl || '');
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
        return;
      }
      setModels(Array.isArray(data.models) ? data.models : []);
    } catch (err) {
      setModelsError(err instanceof Error ? err.message : '加载模型列表失败');
    } finally {
      setModelsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSettings();
    loadModels();
  }, [loadSettings, loadModels]);

  function flash(msg: string, isError = false) {
    if (isError) {
      setError(msg);
      setMessage('');
    } else {
      setMessage(msg);
      setError('');
    }
  }

  async function saveSettings(payload: Record<string, unknown>, successMsg: string) {
    setSaving(true);
    try {
      const res = await fetch('/api/model-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error || '保存失败');
      setSettings((prev) => ({
        baseUrl: data.baseUrl ?? prev?.baseUrl ?? '',
        keyMasked: data.keyMasked ?? prev?.keyMasked ?? '',
        hasKey: Boolean(data.hasKey),
        keySource: data.keySource ?? prev?.keySource ?? 'none',
        customModels: data.customModels ?? prev?.customModels ?? [],
        disabledModels: data.disabledModels ?? prev?.disabledModels ?? [],
        modelCategories: data.modelCategories ?? prev?.modelCategories ?? {},
      }));
      flash(successMsg);
      return true;
    } catch (err) {
      flash(err instanceof Error ? err.message : '保存失败', true);
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveApiConfig() {
    const payload: Record<string, unknown> = { baseUrl: baseUrlInput.trim() };
    if (apiKeyInput.trim()) payload.apiKey = apiKeyInput.trim();
    const ok = await saveSettings(payload, apiKeyInput.trim() ? 'API 配置已保存（含新 Key）' : 'API 地址已保存');
    if (ok) {
      setApiKeyInput('');
      await loadModels(true);
    }
  }

  async function testConnection() {
    setTesting(true);
    flash('正在测试连接…');
    try {
      const res = await fetch('/api/model-settings/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseUrl: baseUrlInput.trim() || undefined,
          apiKey: apiKeyInput.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        if (data.warning) {
          flash(`连接成功：${data.warning}`);
        } else {
          flash(`连接成功：接口可达，当前可列出 ${data.count} 个模型`);
        }
      } else {
        flash(data.error || '连接失败', true);
      }
    } catch (err) {
      flash(err instanceof Error ? err.message : '连接失败', true);
    } finally {
      setTesting(false);
    }
  }

  async function addCustomModel() {
    const id = customId.trim();
    if (!id) {
      flash('请填写模型 ID', true);
      return;
    }
    if (settings?.customModels.some((item) => item.id === id)) {
      flash(`自定义模型已存在：${id}`, true);
      return;
    }
    // 只提交新增的一条：服务端按 id 合并入列表，不会覆盖/丢失已有模型
    const payload: Record<string, unknown> = {
      customModels: [customName.trim() ? { id, name: customName.trim() } : { id }],
    };
    // 新增模型直接带上分类（both 时不写入，保持配置精简）
    if (customCategory !== 'both') {
      payload.modelCategories = { [id]: customCategory };
    }
    const ok = await saveSettings(payload, `已添加自定义模型 ${id}`);
    if (ok) {
      setCustomId('');
      setCustomName('');
      setCustomCategory('both');
      await loadModels(true);
    }
  }

  async function removeCustomModel(id: string) {
    // 按 id 删除（服务端原子操作），不依赖本地全量列表，避免并发时误删别的模型
    const ok = await saveSettings({ customModelsRemove: [id] }, `已删除自定义模型 ${id}`);
    if (ok) await loadModels(true);
  }

  async function setModelCategory(id: string, category: ModelCategory) {
    // 分类为合并语义：只提交当前这一条；both = 取消分类（从 map 中移除该 key）
    const payload: Record<string, unknown> =
      category === 'both'
        ? { modelCategoriesUnset: [id] }
        : { modelCategories: { [id]: category } };
    const ok = await saveSettings(payload, `已将 ${id} 归类为「${CATEGORY_LABEL[category]}」`);
    if (ok) await loadModels(true);
  }

  async function bulkImportCustomModels() {
    // 每行一个模型：「模型ID」或「模型ID|展示名」（兼容全角｜、Tab 分隔）
    const items: CustomModel[] = [];
    const seen = new Set<string>();
    for (const line of bulkText.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(/[|｜\t]/);
      const id = (parts[0] || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const name = (parts[1] || '').trim();
      items.push(name ? { id, name } : { id });
    }
    if (items.length === 0) {
      flash('没有可导入的模型，请每行填写一个模型 ID（可选「模型ID|展示名」）', true);
      return;
    }
    // 合并导入：只追加/更新这批模型，原有模型保留
    const ok = await saveSettings({ customModels: items }, `已批量导入 ${items.length} 个模型（原有模型已保留）`);
    if (ok) {
      setBulkText('');
      setBulkOpen(false);
      await loadModels(true);
    }
  }

  async function toggleDisabled(id: string) {
    const current = settings?.disabledModels || [];
    const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
    const ok = await saveSettings({ disabledModels: next }, next.includes(id) ? `已隐藏模型 ${id}` : `已启用模型 ${id}`);
    if (ok) await loadModels(true);
  }

  const disabledSet = new Set(settings?.disabledModels || []);
  const customIds = new Set((settings?.customModels || []).map((item) => item.id));
  const categoryOf = (id: string): ModelCategory => settings?.modelCategories?.[id] || 'both';

  // 展示列表 = 接口返回的模型 + 隐藏清单里有但列表没有的 ID（兜底，保证隐藏的总能恢复）
  const modelIds = new Set(models.map((item) => item.id));
  const orphanHiddenRows: ModelRow[] = (settings?.disabledModels || [])
    .filter((id) => !modelIds.has(id))
    .map((id) => ({ id, name: id }));
  const displayModels = [...models, ...orphanHiddenRows];

  // 两步评测分组：生成模型（第一步跑 Case）/ 测试模型（第二步评审）。both 同时出现在两组。
  const generatorModels = displayModels.filter((item) => categoryAllows(categoryOf(item.id), 'generator'));
  const evalModels = displayModels.filter((item) => categoryAllows(categoryOf(item.id), 'eval'));

  function renderModelTable(rows: ModelRow[], role: 'generator' | 'eval') {
    return (
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-xs font-bold uppercase tracking-wide text-slate-400">
              <th className="px-3 py-2.5">模型 ID</th>
              <th className="px-3 py-2.5">展示名</th>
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
              return (
                <tr key={`${role}-${item.id}`} className={`border-b border-slate-100 ${hidden ? 'opacity-50' : ''}`}>
                  <td className="px-3 py-2.5 font-mono text-xs font-semibold text-slate-800">{item.id}</td>
                  <td className="px-3 py-2.5">{item.name}</td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`inline-flex rounded-md px-2 py-0.5 text-xs font-bold ${
                        customIds.has(item.id)
                          ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-200'
                          : 'bg-slate-100 text-slate-600 ring-1 ring-slate-200'
                      }`}
                    >
                      {customIds.has(item.id) ? '自定义' : '网关'}
                    </span>
                  </td>
                  <td className="px-3 py-2.5">
                    <select
                      value={category}
                      onChange={(e) => setModelCategory(item.id, e.target.value as ModelCategory)}
                      disabled={!isAdmin || saving}
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-semibold outline-none focus:border-blue-500 disabled:opacity-60"
                      title="该模型出现在哪些步骤的模型下拉中"
                    >
                      <option value="both">生成+测试</option>
                      <option value="generator">仅生成</option>
                      <option value="eval">仅测试</option>
                    </select>
                  </td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`inline-flex rounded-md px-2 py-0.5 text-xs font-bold ${
                        hidden
                          ? 'bg-amber-50 text-amber-700 ring-1 ring-amber-200'
                          : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                      }`}
                    >
                      {hidden ? '已隐藏' : '启用中'}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      onClick={() => toggleDisabled(item.id)}
                      disabled={!isAdmin || saving}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
                    >
                      {hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                      {hidden ? '启用' : '隐藏'}
                    </button>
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
                配置模型 API（地址 / Key），管理模型列表（自定义、隐藏、生成/测试分类）。此处配置优先于环境变量，保存后立即生效。
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => loadModels(true)}
                disabled={modelsLoading}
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
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-700">
              当前账号不是管理员，只能查看，无法修改模型配置。
            </div>
          )}

          {/* ── API 配置 ── */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="font-bold">API 配置</h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  OpenAI 兼容接口（/chat/completions）。Key 仅保存在服务端数据库，不会下发到浏览器。非标准网关可直接填完整端点（如 …/v1/chat/completions）；不支持 /models 列表时请在下方添加自定义模型。
                </p>
              </div>
              {settings && (
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                    settings.hasKey ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'
                  }`}
                >
                  {settings.hasKey ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                  {KEY_SOURCE_LABEL[settings.keySource]}
                </span>
              )}
            </div>

            <div className="grid gap-4 xl:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-500">API 地址（Base URL）</span>
                <input
                  type="text"
                  value={baseUrlInput}
                  onChange={(e) => setBaseUrlInput(e.target.value)}
                  disabled={!isAdmin || saving}
                  placeholder="https://model.zhenguanyu.com/v1"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-sm outline-none focus:border-blue-500 disabled:opacity-60"
                />
                <span className="mt-1 block text-[11px] text-slate-400">可省略 /v1 后缀（自动补全），也可直接填完整端点（…/chat/completions，自动识别）</span>
              </label>

              <label className="block">
                <span className="mb-1.5 block text-xs font-bold text-slate-500">API Key</span>
                <div className="relative">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    disabled={!isAdmin || saving}
                    placeholder={settings?.hasKey ? `当前：${settings.keyMasked}（留空保持不变）` : 'sk-...'}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 pr-10 font-mono text-sm outline-none focus:border-blue-500 disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
                    title={showKey ? '隐藏' : '显示'}
                  >
                    {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
                <span className="mt-1 block text-[11px] text-slate-400">输入新 Key 可替换；留空保持当前 Key 不变</span>
              </label>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                onClick={saveApiConfig}
                disabled={!isAdmin || saving}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-60"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                保存配置
              </button>
              <button
                onClick={testConnection}
                disabled={testing}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-bold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
              >
                {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plug className="h-4 w-4" />}
                测试连接
              </button>
            </div>
          </div>

          {/* ── 自定义模型 ── */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="font-bold">自定义模型</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              网关 /models 未列出的模型 ID 可在此手动加入。加入后按「分类」出现在对应的生成 / 测试模型分组与下拉中。
            </p>

            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="block min-w-[240px] flex-1">
                <span className="mb-1.5 block text-xs font-bold text-slate-500">模型 ID（必填）</span>
                <input
                  type="text"
                  value={customId}
                  onChange={(e) => setCustomId(e.target.value)}
                  disabled={!isAdmin || saving}
                  placeholder="如 model-glm-5.3"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-sm outline-none focus:border-blue-500 disabled:opacity-60"
                />
              </label>
              <label className="block min-w-[180px] flex-1">
                <span className="mb-1.5 block text-xs font-bold text-slate-500">展示名（可选）</span>
                <input
                  type="text"
                  value={customName}
                  onChange={(e) => setCustomName(e.target.value)}
                  disabled={!isAdmin || saving}
                  placeholder="留空自动推断"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm outline-none focus:border-blue-500 disabled:opacity-60"
                />
              </label>
              <label className="block min-w-[150px]">
                <span className="mb-1.5 block text-xs font-bold text-slate-500">分类</span>
                <select
                  value={customCategory}
                  onChange={(e) => setCustomCategory(e.target.value as ModelCategory)}
                  disabled={!isAdmin || saving}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm outline-none focus:border-blue-500 disabled:opacity-60"
                >
                  <option value="both">生成+测试</option>
                  <option value="generator">仅生成</option>
                  <option value="eval">仅测试</option>
                </select>
              </label>
              <button
                onClick={addCustomModel}
                disabled={!isAdmin || saving}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-blue-700 disabled:opacity-60"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                添加
              </button>
              <button
                onClick={() => setBulkOpen((v) => !v)}
                disabled={!isAdmin || saving}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
              >
                {bulkOpen ? '收起批量导入' : '批量导入'}
              </button>
            </div>

            {bulkOpen && (
              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-xs text-slate-500">
                  每行一个模型：「模型ID」或「模型ID|展示名」。导入为<strong className="text-slate-700">合并模式</strong>——只追加/更新这批模型，不会覆盖之前已有的模型。
                </p>
                <textarea
                  value={bulkText}
                  onChange={(e) => setBulkText(e.target.value)}
                  disabled={!isAdmin || saving}
                  rows={6}
                  placeholder={'model-glm-5.3|GLM-5.3\nmodel-qwen3.8-max|Qwen3.8-Max\nmodel-deepseek-v4.1-flash'}
                  className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 font-mono text-sm outline-none focus:border-blue-500 disabled:opacity-60"
                />
                <div className="mt-2 flex items-center gap-2">
                  <button
                    onClick={bulkImportCustomModels}
                    disabled={!isAdmin || saving || !bulkText.trim()}
                    className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-blue-700 disabled:opacity-60"
                  >
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                    导入（保留原有模型）
                  </button>
                  <button
                    onClick={() => {
                      setBulkOpen(false);
                      setBulkText('');
                    }}
                    disabled={saving}
                    className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-bold text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
                  >
                    取消
                  </button>
                </div>
              </div>
            )}

            {(settings?.customModels?.length || 0) > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {settings?.customModels.map((item) => (
                  <span
                    key={item.id}
                    className="inline-flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-bold text-blue-800"
                  >
                    <span className="font-mono">{item.id}</span>
                    {item.name && <span className="text-blue-600">{item.name}</span>}
                    <button
                      onClick={() => removeCustomModel(item.id)}
                      disabled={!isAdmin || saving}
                      className="rounded p-0.5 text-blue-500 transition hover:bg-blue-100 hover:text-rose-600 disabled:opacity-50"
                      title="删除"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* ── 模型列表：按两步评测拆成「生成模型 / 测试模型」两组 ── */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <h2 className="font-bold">模型分组</h2>
                <p className="mt-0.5 text-xs text-slate-400">
                  来自模型网关 /models 与自定义模型的合并结果，按两步评测拆成「生成模型」（第一步跑 Case）与「测试模型」（第二步评审）。
                  分类可在行内切换：「生成+测试」表示两组都出现。隐藏的模型置灰留在列表中，点「启用」即可恢复（不影响历史运行记录）。
                </p>
              </div>
              <div className="flex items-center gap-2">
                {disabledSet.size > 0 && (
                  <button
                    onClick={async () => {
                      const ok = await saveSettings({ disabledModels: [] }, '已恢复全部隐藏模型');
                      if (ok) await loadModels(true);
                    }}
                    disabled={!isAdmin || saving}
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
                暂无可用模型。请检查 API 配置，或在上方添加自定义模型。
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
                        暂无生成模型。可在下方列表把模型分类改为「仅生成」或「生成+测试」。
                      </div>
                    ) : (
                      renderModelTable(generatorModels, 'generator')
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
                        暂无测试模型。可在下方列表把模型分类改为「仅测试」或「生成+测试」。
                      </div>
                    ) : (
                      renderModelTable(evalModels, 'eval')
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
