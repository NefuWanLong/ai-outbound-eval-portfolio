'use client';

import { useEffect, useMemo, useState } from 'react';
import { BarChart3, RefreshCcw, Layers, ExternalLink } from 'lucide-react';
import { AppSidebar } from '@/components/AppSidebar';
import { cachedGet } from '@/lib/client-cache';

type RunRow = {
  runId: string;
  promptId: string;
  promptName: string;
  groupName: string | null;
  provider: string;
  model: string;
  matched: number;
  mismatched: number;
  parseFailed: number;
  apiFailed: number;
  actualCases: number;
  accuracy: number | null;
  startedAt: string | null;
  finishedAt: string | null;
};

type Batch = {
  batchKey: string;
  datasetId: string;
  datasetName: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  promptCount: number;
  modelCount: number;
  runCount: number;
  runs: RunRow[];
};

type AnalyticsData = { batches: Batch[] };

type Dataset = { id: string; name: string };

type RunOption = {
  id: string;
  batchKey: string;
  promptName?: string;
  provider: string;
  model: string;
  batchPromptCount?: number;
  batchModelCount?: number;
  startedAt: string;
};

function formatAccuracy(value: number | null | undefined) {
  if (value === null || value === undefined || Number.isNaN(value)) return '-';
  return `${Math.round(value * 1000) / 10}%`;
}

// 排序规则：待测 Prompt 排最前，其余按版本号倒序（如 V3.3, V3.2, V3.1, v3, v2, v1）
function promptVersionValue(name: string): number {
  const nums = (name.match(/\d+/g) || []).map((n) => Number(n));
  if (nums.length === 0) return 0;
  const [major, ...rest] = nums;
  let frac = 0;
  let scale = 0.01;
  for (const r of rest) {
    frac += r * scale;
    scale *= 0.01;
  }
  return major + frac;
}

function comparePromptName(a: string, b: string): number {
  const aPending = a.includes('待测');
  const bPending = b.includes('待测');
  if (aPending !== bPending) return aPending ? -1 : 1;
  const va = promptVersionValue(a);
  const vb = promptVersionValue(b);
  if (va !== vb) return vb - va;
  return b.localeCompare(a);
}

function formatDate(value: string | null | undefined) {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function accuracyTone(value: number | null | undefined) {
  if (value === null || value === undefined) return 'text-slate-400';
  if (value >= 0.85) return 'text-emerald-600';
  if (value >= 0.6) return 'text-amber-600';
  return 'text-rose-600';
}

function AccuracyBar({ value }: { value: number | null | undefined }) {
  const pct = value === null || value === undefined ? 0 : Math.round(value * 100);
  const color = value === null || value === undefined ? 'bg-slate-200' : value >= 0.85 ? 'bg-emerald-500' : value >= 0.6 ? 'bg-amber-500' : 'bg-rose-500';
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className={`w-12 text-right text-xs font-bold tabular-nums ${accuracyTone(value)}`}>{formatAccuracy(value)}</span>
    </div>
  );
}

function providerLabel(provider: string) {
  return provider === 'claude' ? 'Claude' : provider === 'codex' ? 'Codex' : provider;
}

export default function AnalyticsPage() {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [runOptions, setRunOptions] = useState<RunOption[]>([]);
  const [datasetId, setDatasetId] = useState<string>('');
  const [promptId, setPromptId] = useState<string>('');
  const [model, setModel] = useState<string>(''); // provider:model
  const [batchKey, setBatchKey] = useState<string>(''); // 某一次运行/批次
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    cachedGet<{ datasets?: Record<string, unknown>[] }>('/api/datasets')
      .then((r) => setDatasets((r.data?.datasets || []).map((x: Record<string, unknown>) => ({ id: String(x.id), name: String(x.name) }))))
      .catch(() => {});
  }, []);

  // 加载运行列表，用于「某一次运行」下拉；随 Dataset 变化重新拉取
  useEffect(() => {
    const url = datasetId ? `/api/runs?datasetId=${encodeURIComponent(datasetId)}` : '/api/runs';
    fetch(url)
      .then((r) => r.json())
      .then((json) => {
        const runs = (json.runs || []) as Record<string, unknown>[];
        setRunOptions(runs.map((x) => ({
          id: String(x.id),
          batchKey: String(x.batchKey || x.matrixBatchId || x.id),
          promptName: x.promptName as string | undefined,
          provider: String(x.provider),
          model: String(x.model),
          batchPromptCount: x.batchPromptCount as number | undefined,
          batchModelCount: x.batchModelCount as number | undefined,
          startedAt: String(x.startedAt || x.batchStartedAt || ''),
        })));
      })
      .catch(() => setRunOptions([]));
  }, [datasetId]);

  // 「某一次运行」下拉：按 batchKey 聚合去重
  const batchOptions = useMemo(() => {
    const map = new Map<string, RunOption & { runCount: number }>();
    for (const r of runOptions) {
      const existing = map.get(r.batchKey);
      if (existing) existing.runCount += 1;
      else map.set(r.batchKey, { ...r, runCount: 1 });
    }
    return Array.from(map.values());
  }, [runOptions]);

  // Prompt / 模型下拉选项：从当前批次数据里提取
  const promptSelectOptions = useMemo(() => {
    if (!data?.batches) return [];
    const map = new Map<string, string>();
    for (const b of data.batches) for (const r of b.runs) map.set(r.promptId, r.promptName);
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => comparePromptName(a.name, b.name));
  }, [data]);

  const modelSelectOptions = useMemo(() => {
    if (!data?.batches) return [];
    const map = new Map<string, { key: string; provider: string; model: string }>();
    for (const b of data.batches) for (const r of b.runs) map.set(`${r.provider}:${r.model}`, { key: `${r.provider}:${r.model}`, provider: r.provider, model: r.model });
    return Array.from(map.values());
  }, [data]);

  const load = useMemo(
    () => async () => {
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams();
        if (datasetId) qs.set('datasetId', datasetId);
        if (promptId) qs.set('promptId', promptId);
        if (model) qs.set('model', model);
        if (batchKey) qs.set('batchKey', batchKey);
        const url = qs.toString() ? `/api/analytics?${qs.toString()}` : '/api/analytics';
        const res = await fetch(url);
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '加载失败');
        setData(json);
      } catch (e) {
        setError(e instanceof Error ? e.message : '加载失败');
      } finally {
        setLoading(false);
      }
    },
    [datasetId, promptId, model, batchKey]
  );

  useEffect(() => {
    load();
  }, [load]);

  const hasFilter = Boolean(datasetId || promptId || model || batchKey);
  function clearFilters() {
    setDatasetId('');
    setPromptId('');
    setModel('');
    setBatchKey('');
  }

  return (
    <div className="flex min-h-screen bg-slate-50">
      <AppSidebar />
      <main className="flex-1 px-6 py-6 lg:px-10">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-black text-slate-900">
              <BarChart3 className="h-5 w-5 text-blue-600" /> 结果汇总
            </h1>
            <p className="mt-1 text-sm text-slate-500">按运行批次组织，每个批次内按 Prompt / 模型逐条对比准确率。</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={datasetId}
              onChange={(e) => setDatasetId(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm focus:border-blue-400 focus:outline-none"
            >
              <option value="">全部 Dataset</option>
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>{d.name}</option>
              ))}
            </select>
            <select
              value={promptId}
              onChange={(e) => setPromptId(e.target.value)}
              className="max-w-[220px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm focus:border-blue-400 focus:outline-none"
            >
              <option value="">全部 Prompt</option>
              {promptSelectOptions.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="max-w-[220px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm focus:border-blue-400 focus:outline-none"
            >
              <option value="">全部模型</option>
              {modelSelectOptions.map((m) => (
                <option key={m.key} value={m.key}>{m.model}（{providerLabel(m.provider)}）</option>
              ))}
            </select>
            <select
              value={batchKey}
              onChange={(e) => setBatchKey(e.target.value)}
              className="max-w-[280px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm focus:border-blue-400 focus:outline-none"
            >
              <option value="">全部运行批次</option>
              {batchOptions.map((b) => {
                const isMatrix = b.runCount > 1;
                const label = isMatrix
                  ? `${formatDate(b.startedAt)} · 矩阵批次（${b.batchPromptCount ?? '?'}P×${b.batchModelCount ?? '?'}M）`
                  : `${formatDate(b.startedAt)} · ${b.promptName || '-'} / ${b.model}`;
                return <option key={b.batchKey} value={b.batchKey}>{label}</option>;
              })}
            </select>
            {hasFilter && (
              <button
                onClick={clearFilters}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-500 shadow-sm hover:bg-slate-50"
              >
                清除筛选
              </button>
            )}
            <button
              onClick={() => load()}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50"
            >
              <RefreshCcw className="h-4 w-4" /> 刷新
            </button>
          </div>
        </header>

        {error ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-700">{error}</div>
        ) : null}

        {loading && !data ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-400">加载中…</div>
        ) : null}

        {data && data.batches.length === 0 && !loading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-400">暂无已完成的运行批次</div>
        ) : null}

        {data && data.batches.length > 0 ? (
          <div className="space-y-6">
            {data.batches.map((b) => (
              <BatchCard key={b.batchKey} batch={b} />
            ))}
          </div>
        ) : null}
      </main>
    </div>
  );
}

// 单个批次卡片：批次头 + 批次内按 Prompt / 模型逐条列出
function BatchCard({ batch }: { batch: Batch }) {
  const isMatrix = batch.runCount > 1;
  // 批次内 run：先按 Prompt 名排序，再按模型名
  const rows = useMemo(() => {
    return [...batch.runs].sort((a, b) => {
      const p = comparePromptName(a.promptName, b.promptName);
      if (p !== 0) return p;
      return `${a.provider}:${a.model}`.localeCompare(`${b.provider}:${b.model}`);
    });
  }, [batch.runs]);

  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 px-5 py-4">
        <Layers className="h-4 w-4 text-blue-600" />
        <span className="text-sm font-bold text-slate-900">{formatDate(batch.startedAt)}</span>
        <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-600">
          {isMatrix ? `矩阵批次 ${batch.promptCount}P × ${batch.modelCount}M` : '单次运行'}
        </span>
        {batch.datasetName ? <span className="text-xs text-slate-400">{batch.datasetName}</span> : null}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
              <th className="px-5 py-3">Prompt</th>
              <th className="px-5 py-3">模型</th>
              <th className="px-5 py-3">准确率</th>
              <th className="px-5 py-3 text-right">命中</th>
              <th className="px-5 py-3 text-right">未命中</th>
              <th className="px-5 py-3 text-right">异常</th>
              <th className="px-5 py-3 text-right">评测次数</th>
              <th className="px-5 py-3 text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.runId} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                <td className="px-5 py-3">
                  <div className="font-semibold text-slate-900">{r.promptName}</div>
                  {r.groupName ? <div className="text-xs text-slate-400">{r.groupName}</div> : null}
                </td>
                <td className="px-5 py-3">
                  <span className="font-medium text-slate-800">{r.model}</span>
                  <span className="ml-2 text-xs text-slate-400">{providerLabel(r.provider)}</span>
                </td>
                <td className="px-5 py-3"><AccuracyBar value={r.accuracy} /></td>
                <td className="px-5 py-3 text-right font-semibold text-emerald-600 tabular-nums">{r.matched}</td>
                <td className="px-5 py-3 text-right font-semibold text-rose-600 tabular-nums">{r.mismatched}</td>
                <td className="px-5 py-3 text-right text-slate-400 tabular-nums">{r.parseFailed + r.apiFailed}</td>
                <td className="px-5 py-3 text-right text-slate-500 tabular-nums">{r.actualCases}</td>
                <td className="px-5 py-3 text-right">
                  <a
                    href={`/runs/${r.runId}`}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-700"
                  >
                    查看详情<ExternalLink className="h-3 w-3" />
                  </a>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
