'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { BarChart3, RefreshCcw, Layers, ExternalLink, ChevronDown, ChevronRight, Trash2 } from 'lucide-react';
import { AppSidebar } from '@/components/AppSidebar';
import { cachedGet } from '@/lib/client-cache';
import ConfirmDialog from '@/components/ConfirmDialog';

// 「运行批次」下拉的「全部批次」选项值
const ALL_BATCHES = '__all__';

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
  confusion: ConfusionMatrix;
  startedAt: string | null;
  finishedAt: string | null;
};

type ConfusionMatrix = { tp: number; fn: number; fp: number; tn: number };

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
  const [datasetId, setDatasetId] = useState<string>('');
  const [promptId, setPromptId] = useState<string>('');
  const [model, setModel] = useState<string>(''); // provider:model
  // 当前查看的批次：null=默认（最新批次），ALL_BATCHES=全部，其余为具体 batchKey
  const [batchView, setBatchView] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingBatch, setPendingBatch] = useState<Batch | null>(null);
  const [deletingKey, setDeletingKey] = useState('');
  const [pageSize, setPageSize] = useState(20);
  const [page, setPage] = useState(1);

  // 初始若带 ?datasetId= 则限定 Dataset 范围（沿用运行结果页的跳转能力）
  useEffect(() => {
    const scoped = new URLSearchParams(window.location.search).get('datasetId');
    if (scoped) setDatasetId(scoped);
  }, []);

  useEffect(() => {
    cachedGet<{ datasets?: Record<string, unknown>[] }>('/api/datasets')
      .then((r) => setDatasets((r.data?.datasets || []).map((x: Record<string, unknown>) => ({ id: String(x.id), name: String(x.name) }))))
      .catch(() => {});
  }, []);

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
    [datasetId, promptId, model]
  );

  useEffect(() => {
    load();
  }, [load]);

  const allBatches = data?.batches ?? [];
  // 有效的批次视图：batchView 为 null（默认）或指向已不存在的批次时，展示全部批次
  const effectiveView = useMemo(() => {
    if (batchView && batchView !== ALL_BATCHES && allBatches.some((b) => b.batchKey === batchView)) return batchView;
    return ALL_BATCHES; // 默认展示全部运行结果（后端已按最近时间倒序，最新的在最上面）
  }, [batchView, allBatches]);

  // 实际渲染的批次：默认只展示最新一个，可切换到某批次或「全部」
  const visibleBatches = useMemo(() => {
    if (effectiveView === ALL_BATCHES) return allBatches;
    return allBatches.filter((b) => b.batchKey === effectiveView);
  }, [allBatches, effectiveView]);

  const totalPages = Math.max(1, Math.ceil(visibleBatches.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pagedBatches = useMemo(
    () => visibleBatches.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [visibleBatches, currentPage, pageSize]
  );

  // 筛选、每页条数或批次总数变化时回到第 1 页
  useEffect(() => { setPage(1); }, [effectiveView, pageSize, visibleBatches.length]);

  const hasFilter = Boolean(datasetId || promptId || model || (batchView && batchView !== ALL_BATCHES));
  function clearFilters() {
    setDatasetId('');
    setPromptId('');
    setModel('');
    setBatchView(null);
  }

  async function confirmDelete() {
    const batch = pendingBatch;
    if (!batch) return;
    setDeletingKey(batch.batchKey);
    setError(null);
    try {
      const single = batch.runs.length === 1;
      const endpoint = single ? `/api/runs/${batch.runs[0].runId}` : `/api/run-batches/${batch.batchKey}`;
      const res = await fetch(endpoint, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || '删除失败');
      // 若删的正是当前查看的批次，回退到默认（最新批次）
      if (batchView === batch.batchKey) setBatchView(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败');
    } finally {
      setDeletingKey('');
      setPendingBatch(null);
    }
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

        {data && allBatches.length === 0 && !loading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-400">暂无已完成的运行批次</div>
        ) : null}

        {data && visibleBatches.length > 0 ? (
          <div className="space-y-6">
            {pagedBatches.map((b, idx) => (
              <BatchCard key={b.batchKey} batch={b} deleting={deletingKey === b.batchKey} onDelete={() => setPendingBatch(b)} expandFirst={idx === 0} />
            ))}
            <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3 text-sm text-slate-600 shadow-sm sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <span className="text-slate-500">每页</span>
                <select
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm font-bold text-slate-700"
                >
                  <option value={20}>20</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
                <span className="text-slate-500">个批次 · 共 {visibleBatches.length} 个</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage <= 1}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  上一页
                </button>
                <span className="text-xs font-semibold text-slate-500">{currentPage} / {totalPages}</span>
                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={currentPage >= totalPages}
                  className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  下一页
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </main>

      <ConfirmDialog
        open={!!pendingBatch}
        title="删除运行记录"
        message={pendingBatch && pendingBatch.runs.length > 1
          ? <>确认删除该批次的 <span className="font-semibold text-slate-900">{pendingBatch.runs.length}</span> 条运行记录？</>
          : <>确认删除这条运行记录？</>}
        detail="此操作不可恢复。"
        loading={!!deletingKey}
        onConfirm={confirmDelete}
        onCancel={() => { if (!deletingKey) setPendingBatch(null); }}
      />
    </div>
  );
}

// 混淆矩阵：以 goodcase 为正类，展示 2×2（期望 × 预测）
function ConfusionMatrixView({ cm }: { cm: ConfusionMatrix }) {
  const total = cm.tp + cm.fn + cm.fp + cm.tn;
  if (total === 0) {
    return <div className="text-xs text-slate-400">该次运行没有可用于混淆矩阵的有效判定（需期望和预测均为 goodcase / badcase）。</div>;
  }
  const precision = cm.tp + cm.fp > 0 ? cm.tp / (cm.tp + cm.fp) : null;
  const recall = cm.tp + cm.fn > 0 ? cm.tp / (cm.tp + cm.fn) : null;
  const cell = (v: number, tone: 'good' | 'bad') => (
    <td className={`px-3 py-2.5 text-center font-bold tabular-nums ${tone === 'good' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>{v}</td>
  );
  return (
    <div className="flex flex-wrap items-start gap-5">
      <table className="text-xs">
        <thead>
          <tr className="text-slate-400">
            <th className="px-3 py-1.5" />
            <th className="px-3 py-1.5" />
            <th colSpan={2} className="px-3 py-1.5 text-center font-semibold">预测</th>
          </tr>
          <tr className="text-slate-500">
            <th className="px-3 py-1.5" />
            <th className="px-3 py-1.5" />
            <th className="px-3 py-1.5 text-center font-semibold">goodcase</th>
            <th className="px-3 py-1.5 text-center font-semibold">badcase</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th rowSpan={2} className="px-2 py-1.5 text-center align-middle font-semibold text-slate-500 [writing-mode:vertical-rl]">期望</th>
            <th className="px-3 py-2.5 text-right font-semibold text-slate-500">goodcase</th>
            {cell(cm.tp, 'good')}
            {cell(cm.fn, 'bad')}
          </tr>
          <tr>
            <th className="px-3 py-2.5 text-right font-semibold text-slate-500">badcase</th>
            {cell(cm.fp, 'bad')}
            {cell(cm.tn, 'good')}
          </tr>
        </tbody>
      </table>
      <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs text-slate-500">
        <div>真阳 TP <b className="text-slate-800">{cm.tp}</b></div>
        <div>假阴 FN <b className="text-slate-800">{cm.fn}</b></div>
        <div>假阳 FP <b className="text-slate-800">{cm.fp}</b></div>
        <div>真阴 TN <b className="text-slate-800">{cm.tn}</b></div>
        <div>精确率 <b className="text-slate-800">{precision === null ? '-' : formatAccuracy(precision)}</b></div>
        <div>召回率 <b className="text-slate-800">{recall === null ? '-' : formatAccuracy(recall)}</b></div>
      </div>
    </div>
  );
}

// 单个批次卡片：批次头 + 批次内按 Prompt / 模型逐条列出
function BatchCard({ batch, deleting, onDelete, expandFirst = false }: { batch: Batch; deleting: boolean; onDelete: () => void; expandFirst?: boolean }) {
  const isMatrix = batch.runCount > 1;
  // 批次内 run：先按 Prompt 名排序，再按模型名
  const rows = useMemo(() => {
    return [...batch.runs].sort((a, b) => {
      const p = comparePromptName(a.promptName, b.promptName);
      if (p !== 0) return p;
      return `${a.provider}:${a.model}`.localeCompare(`${b.provider}:${b.model}`);
    });
  }, [batch.runs]);
  // 第一个批次默认展开首行的混淆矩阵
  const [expanded, setExpanded] = useState<Set<string>>(() =>
    expandFirst && rows[0] ? new Set([rows[0].runId]) : new Set()
  );
  const toggle = (runId: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(runId)) next.delete(runId);
      else next.add(runId);
      return next;
    });

  return (
    <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-slate-100 px-5 py-4">
        <Layers className="h-4 w-4 text-blue-600" />
        <span className="text-sm font-bold text-slate-900">{formatDate(batch.startedAt)}</span>
        <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-600">
          {isMatrix ? `矩阵批次 ${batch.promptCount}P × ${batch.modelCount}M` : '单次运行'}
        </span>
        {batch.datasetName ? <span className="text-xs text-slate-400">{batch.datasetName}</span> : null}
        <button
          onClick={onDelete}
          disabled={deleting}
          title="删除记录"
          className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-bold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
        >
          <Trash2 className="h-3.5 w-3.5" />{deleting ? '删除中' : '删除'}
        </button>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
              <th className="w-8 px-2 py-3" />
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
            {rows.map((r) => {
              const isOpen = expanded.has(r.runId);
              return (
                <React.Fragment key={r.runId}>
                  <tr className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                    <td className="px-2 py-3 text-center">
                      <button
                        onClick={() => toggle(r.runId)}
                        className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        aria-label={isOpen ? '收起混淆矩阵' : '展开混淆矩阵'}
                      >
                        {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      </button>
                    </td>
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
                      <Link
                        href={`/runs/${r.runId}`}
                        prefetch
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-700"
                      >
                        查看详情<ExternalLink className="h-3 w-3" />
                      </Link>
                    </td>
                  </tr>
                  {isOpen ? (
                    <tr className="border-b border-slate-50 bg-slate-50/40">
                      <td className="px-2 py-4" />
                      <td colSpan={8} className="px-5 py-4">
                        <div className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">混淆矩阵（以 goodcase 为正类）</div>
                        <ConfusionMatrixView cm={r.confusion} />
                      </td>
                    </tr>
                  ) : null}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
