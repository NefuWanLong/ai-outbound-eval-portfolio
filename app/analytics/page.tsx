'use client';

import { useEffect, useMemo, useState } from 'react';
import { BarChart3, RefreshCcw, TerminalSquare, Cpu, ListChecks, AlertTriangle, Grid3x3 } from 'lucide-react';
import { AppSidebar } from '@/components/AppSidebar';
import { cachedGet } from '@/lib/client-cache';

type Overview = {
  totalRuns: number;
  promptCount: number;
  modelCount: number;
  datasetCount: number;
  matched: number;
  mismatched: number;
  parseFailed: number;
  apiFailed: number;
  actualCases: number;
  accuracy: number | null;
};

type PromptStat = {
  promptId: string;
  promptName: string;
  groupName: string | null;
  runCount: number;
  modelCount: number;
  matched: number;
  mismatched: number;
  parseFailed: number;
  apiFailed: number;
  accuracy: number | null;
  lastRunAt: string | null;
};

type ModelStat = {
  provider: string;
  model: string;
  runCount: number;
  promptCount: number;
  matched: number;
  mismatched: number;
  parseFailed: number;
  apiFailed: number;
  accuracy: number | null;
  lastRunAt: string | null;
};

type PromptModelStat = {
  promptId: string;
  promptName: string;
  groupName: string | null;
  provider: string;
  model: string;
  runCount: number;
  matched: number;
  mismatched: number;
  parseFailed: number;
  apiFailed: number;
  accuracy: number | null;
  lastRunAt: string | null;
};

type CaseStat = {
  caseId: string;
  expectedLabel: string | null;
  category: string | null;
  scored: number;
  matched: number;
  mismatched: number;
  parseFailed: number;
  apiFailed: number;
  attempts: number;
  accuracy: number | null;
};

type Metrics = {
  tp: number;
  fp: number;
  tn: number;
  fn: number;
  total: number;
  accuracy: number | null;
  precision: number | null;
  recall: number | null;
  f1: number | null;
  positiveSupport: number;
  negativeSupport: number;
};

type ConfusionData = {
  positiveClass: string;
  overall: Metrics;
  byPrompt: (Metrics & { promptId: string; promptName: string })[];
  byModel: (Metrics & { provider: string; model: string })[];
};

type AnalyticsData = {
  overview: Overview;
  prompts: PromptStat[];
  promptModels: PromptModelStat[];
  models: ModelStat[];
  cases: CaseStat[];
  confusion: ConfusionData;
};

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
  datasetName?: string;
};

function formatAccuracy(value: number | null | undefined) {
  if (value === null || value === undefined || Number.isNaN(value)) return '-';
  return `${Math.round(value * 1000) / 10}%`;
}

// 排序规则：待测 Prompt 排最前，其余按版本号倒序（如 V3.3, V3.2, V3.1, v3, v2, v1）
function promptVersionValue(name: string): number {
  const nums = (name.match(/\d+/g) || []).map((n) => Number(n));
  if (nums.length === 0) return 0;
  // 拼成可比较的小数：主版本.次版本，如 [3,3] -> 3.03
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
  if (va !== vb) return vb - va; // 版本号倒序
  return b.localeCompare(a);
}

function formatDate(value: string | null | undefined) {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

// 逆序排序：按最近运行时间倒序（最新运行的排最上面），无时间的排最后
function recencyValue(value: string | null | undefined): number {
  if (!value) return 0;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? 0 : t;
}

// 按最近运行时间倒序；时间相同时用 Prompt 版本号作为次级排序，保持稳定顺序
function compareByRecency(aLast: string | null | undefined, bLast: string | null | undefined, aName?: string, bName?: string): number {
  const diff = recencyValue(bLast) - recencyValue(aLast);
  if (diff !== 0) return diff;
  if (aName !== undefined && bName !== undefined) return comparePromptName(aName, bName);
  return 0;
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
      <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className={`w-12 text-right text-xs font-bold tabular-nums ${accuracyTone(value)}`}>{formatAccuracy(value)}</span>
    </div>
  );
}

function providerLabel(provider: string) {
  return provider === 'claude' ? 'Claude' : provider === 'codex' ? 'Codex' : provider;
}

function formatMetric(value: number | null | undefined) {
  if (value === null || value === undefined || Number.isNaN(value)) return '-';
  return `${Math.round(value * 1000) / 10}%`;
}

// 单个指标小卡片
function MetricPill({ label, value, hint }: { label: string; value: number | null; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</span>
        {hint ? <span className="text-[10px] text-slate-300">{hint}</span> : null}
      </div>
      <div className={`mt-1.5 text-xl font-black tabular-nums ${accuracyTone(value)}`}>{formatMetric(value)}</div>
    </div>
  );
}

// 2×2 混淆矩阵表格（正类 = badcase）
function ConfusionMatrix({ m }: { m: Metrics }) {
  const cell = (n: number, tone: 'good' | 'bad' | 'muted') => {
    const color = tone === 'good' ? 'bg-emerald-50 text-emerald-700' : tone === 'bad' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-700';
    return <div className={`rounded-lg px-3 py-4 text-center text-lg font-black tabular-nums ${color}`}>{n}</div>;
  };
  return (
    <div>
      <div className="grid grid-cols-[auto_1fr_1fr] gap-2 text-xs">
        <div />
        <div className="text-center font-semibold text-slate-500">预测 badcase</div>
        <div className="text-center font-semibold text-slate-500">预测 goodcase</div>
        <div className="flex items-center justify-end pr-2 font-semibold text-slate-500">真实 badcase</div>
        {cell(m.tp, 'good')}
        {cell(m.fn, 'bad')}
        <div className="flex items-center justify-end pr-2 font-semibold text-slate-500">真实 goodcase</div>
        {cell(m.fp, 'bad')}
        {cell(m.tn, 'good')}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
        <span>TP {m.tp}（真实 bad·预测 bad）</span>
        <span>FN {m.fn}（漏报）</span>
        <span>FP {m.fp}（误报）</span>
        <span>TN {m.tn}（真实 good·预测 good）</span>
      </div>
    </div>
  );
}

function StatCard({ label, value, sub, icon: Icon }: { label: string; value: string; sub?: string; icon: typeof BarChart3 }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</span>
        <Icon className="h-4 w-4 text-slate-300" />
      </div>
      <div className="mt-3 text-2xl font-black text-slate-900 tabular-nums">{value}</div>
      {sub ? <div className="mt-1 text-xs text-slate-500">{sub}</div> : null}
    </div>
  );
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
  const [caseFilter, setCaseFilter] = useState<'all' | 'problem'>('all');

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
          datasetName: x.datasetName as string | undefined,
        })));
      })
      .catch(() => setRunOptions([]));
  }, [datasetId]);

  // 「某一次运行」下拉：按 batchKey 聚合去重（同一批次的多个 run 只显示一条）
  const batchOptions = useMemo(() => {
    const map = new Map<string, RunOption & { runCount: number }>();
    for (const r of runOptions) {
      const existing = map.get(r.batchKey);
      if (existing) existing.runCount += 1;
      else map.set(r.batchKey, { ...r, runCount: 1 });
    }
    return Array.from(map.values());
  }, [runOptions]);

  // Prompt 下拉选项（来自已完成的运行汇总）
  const promptSelectOptions = useMemo(() => {
    if (!data?.prompts) return [];
    return [...data.prompts]
      .map((p) => ({ id: p.promptId, name: p.promptName }))
      .sort((a, b) => comparePromptName(a.name, b.name));
  }, [data]);

  // 模型下拉选项
  const modelSelectOptions = useMemo(() => {
    if (!data?.models) return [];
    return data.models.map((m) => ({ key: `${m.provider}:${m.model}`, provider: m.provider, model: m.model }));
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

  const promptModelGroups = useMemo(() => {
    if (!data?.promptModels) return [];
    const map = new Map<string, { promptId: string; promptName: string; groupName: string | null; rows: PromptModelStat[] }>();
    for (const pm of data.promptModels) {
      let g = map.get(pm.promptId);
      if (!g) {
        g = { promptId: pm.promptId, promptName: pm.promptName, groupName: pm.groupName, rows: [] };
        map.set(pm.promptId, g);
      }
      g.rows.push(pm);
    }
    // 组内按最近运行时间倒序
    const groupList = Array.from(map.values());
    groupList.forEach((g) => g.rows.sort((a, b) => compareByRecency(a.lastRunAt, b.lastRunAt)));
    // 组间按该组最近一次运行时间倒序（最新运行的 Prompt 排最上），时间相同再按版本号
    const groupLast = (g: { rows: PromptModelStat[] }) => g.rows.reduce((max, r) => Math.max(max, recencyValue(r.lastRunAt)), 0);
    return groupList.sort((a, b) => {
      const diff = groupLast(b) - groupLast(a);
      if (diff !== 0) return diff;
      return comparePromptName(a.promptName, b.promptName);
    });
  }, [data]);

  const filteredCases = useMemo(() => {
    if (!data) return [];
    if (caseFilter === 'problem') return data.cases.filter((c) => (c.accuracy ?? 1) < 1 || c.parseFailed > 0 || c.apiFailed > 0);
    return data.cases;
  }, [data, caseFilter]);

  const ov = data?.overview;

  return (
    <div className="flex min-h-screen bg-slate-50">
      <AppSidebar />
      <main className="flex-1 px-6 py-6 lg:px-10">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-black text-slate-900">
              <BarChart3 className="h-5 w-5 text-blue-600" /> 结果汇总
            </h1>
            <p className="mt-1 text-sm text-slate-500">跨批次统计不同 Prompt、不同模型的准确率，以及 case 级别的表现分析。</p>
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

        {data ? (
          <div className="space-y-8">
            {/* 概览 */}
            <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <StatCard label="总体准确率" value={formatAccuracy(ov?.accuracy)} sub={`命中 ${ov?.matched ?? 0} / 未命中 ${ov?.mismatched ?? 0}`} icon={BarChart3} />
              <StatCard label="已完成运行" value={String(ov?.totalRuns ?? 0)} sub={`${ov?.actualCases ?? 0} 次 case 调用`} icon={ListChecks} />
              <StatCard label="Prompt / 模型" value={`${ov?.promptCount ?? 0} / ${ov?.modelCount ?? 0}`} sub={`${ov?.datasetCount ?? 0} 个数据集`} icon={TerminalSquare} />
              <StatCard label="异常（不计权重）" value={String((ov?.parseFailed ?? 0) + (ov?.apiFailed ?? 0))} sub={`解析失败 ${ov?.parseFailed ?? 0} · API 失败 ${ov?.apiFailed ?? 0}`} icon={AlertTriangle} />
            </section>

            {/* 混淆矩阵与分类指标 */}
            <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-4">
                <Grid3x3 className="h-4 w-4 text-blue-600" />
                <h2 className="text-sm font-bold text-slate-900">混淆矩阵与分类指标</h2>
                <span className="text-xs text-slate-400">正类 = badcase · 仅统计已完成且成功解析的 case</span>
              </div>
              {data.confusion.overall.total === 0 ? (
                <div className="px-5 py-8 text-center text-sm text-slate-400">暂无可用于计算指标的记录</div>
              ) : (
                <div className="space-y-6 px-5 py-5">
                  {/* 总体 */}
                  <div className="grid gap-5 lg:grid-cols-[minmax(0,340px)_1fr]">
                    <div>
                      <div className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-400">总体混淆矩阵</div>
                      <ConfusionMatrix m={data.confusion.overall} />
                    </div>
                    <div>
                      <div className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-400">总体指标</div>
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <MetricPill label="Accuracy" value={data.confusion.overall.accuracy} hint={`n=${data.confusion.overall.total}`} />
                        <MetricPill label="Precision" value={data.confusion.overall.precision} hint="TP/(TP+FP)" />
                        <MetricPill label="Recall" value={data.confusion.overall.recall} hint="TP/(TP+FN)" />
                        <MetricPill label="F1" value={data.confusion.overall.f1} hint="badcase" />
                      </div>
                      <div className="mt-3 text-xs text-slate-400">
                        样本分布：badcase {data.confusion.overall.positiveSupport} · goodcase {data.confusion.overall.negativeSupport}
                      </div>
                    </div>
                  </div>

                  {/* 按 Prompt 指标表 */}
                  {data.confusion.byPrompt.length > 0 ? (
                    <div>
                      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">按 Prompt 指标</div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                              <th className="py-2 pr-4">Prompt</th>
                              <th className="py-2 pr-4 text-right">Accuracy</th>
                              <th className="py-2 pr-4 text-right">Precision</th>
                              <th className="py-2 pr-4 text-right">Recall</th>
                              <th className="py-2 pr-4 text-right">F1</th>
                              <th className="py-2 pr-4 text-right">TP/FP/TN/FN</th>
                            </tr>
                          </thead>
                          <tbody>
                            {[...data.confusion.byPrompt].sort((a, b) => comparePromptName(a.promptName, b.promptName)).map((p) => (
                              <tr key={p.promptId} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                                <td className="py-2 pr-4 font-semibold text-slate-800">{p.promptName}</td>
                                <td className={`py-2 pr-4 text-right font-bold tabular-nums ${accuracyTone(p.accuracy)}`}>{formatMetric(p.accuracy)}</td>
                                <td className="py-2 pr-4 text-right tabular-nums text-slate-600">{formatMetric(p.precision)}</td>
                                <td className="py-2 pr-4 text-right tabular-nums text-slate-600">{formatMetric(p.recall)}</td>
                                <td className={`py-2 pr-4 text-right font-bold tabular-nums ${accuracyTone(p.f1)}`}>{formatMetric(p.f1)}</td>
                                <td className="py-2 pr-4 text-right font-mono text-xs text-slate-400">{p.tp}/{p.fp}/{p.tn}/{p.fn}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : null}

                  {/* 按模型指标表 */}
                  {data.confusion.byModel.length > 0 ? (
                    <div>
                      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">按模型指标</div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                              <th className="py-2 pr-4">模型</th>
                              <th className="py-2 pr-4 text-right">Accuracy</th>
                              <th className="py-2 pr-4 text-right">Precision</th>
                              <th className="py-2 pr-4 text-right">Recall</th>
                              <th className="py-2 pr-4 text-right">F1</th>
                              <th className="py-2 pr-4 text-right">TP/FP/TN/FN</th>
                            </tr>
                          </thead>
                          <tbody>
                            {data.confusion.byModel.map((m) => (
                              <tr key={`${m.provider}:${m.model}`} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                                <td className="py-2 pr-4">
                                  <span className="font-medium text-slate-800">{m.model}</span>
                                  <span className="ml-2 text-xs text-slate-400">{providerLabel(m.provider)}</span>
                                </td>
                                <td className={`py-2 pr-4 text-right font-bold tabular-nums ${accuracyTone(m.accuracy)}`}>{formatMetric(m.accuracy)}</td>
                                <td className="py-2 pr-4 text-right tabular-nums text-slate-600">{formatMetric(m.precision)}</td>
                                <td className="py-2 pr-4 text-right tabular-nums text-slate-600">{formatMetric(m.recall)}</td>
                                <td className={`py-2 pr-4 text-right font-bold tabular-nums ${accuracyTone(m.f1)}`}>{formatMetric(m.f1)}</td>
                                <td className="py-2 pr-4 text-right font-mono text-xs text-slate-400">{m.tp}/{m.fp}/{m.tn}/{m.fn}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
            </section>

            {/* 按 Prompt */}
            <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-4">
                <TerminalSquare className="h-4 w-4 text-blue-600" />
                <h2 className="text-sm font-bold text-slate-900">按 Prompt 汇总</h2>
                <span className="text-xs text-slate-400">共 {data.prompts.length} 个</span>
              </div>
              {data.prompts.length === 0 ? (
                <div className="px-5 py-8 text-center text-sm text-slate-400">暂无已完成的运行记录</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                        <th className="px-5 py-3">Prompt</th>
                        <th className="px-5 py-3">准确率</th>
                        <th className="px-5 py-3 text-right">命中</th>
                        <th className="px-5 py-3 text-right">未命中</th>
                        <th className="px-5 py-3 text-right">异常</th>
                        <th className="px-5 py-3 text-right">运行 / 模型</th>
                        <th className="px-5 py-3 text-right">最近运行</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...data.prompts].sort((a, b) => compareByRecency(a.lastRunAt, b.lastRunAt, a.promptName, b.promptName)).map((p) => (
                        <tr key={p.promptId} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                          <td className="px-5 py-3">
                            <div className="font-semibold text-slate-900">{p.promptName}</div>
                            {p.groupName ? <div className="text-xs text-slate-400">{p.groupName}</div> : null}
                          </td>
                          <td className="px-5 py-3"><AccuracyBar value={p.accuracy} /></td>
                          <td className="px-5 py-3 text-right font-semibold text-emerald-600 tabular-nums">{p.matched}</td>
                          <td className="px-5 py-3 text-right font-semibold text-rose-600 tabular-nums">{p.mismatched}</td>
                          <td className="px-5 py-3 text-right text-slate-400 tabular-nums">{p.parseFailed + p.apiFailed}</td>
                          <td className="px-5 py-3 text-right text-slate-500 tabular-nums">{p.runCount} / {p.modelCount}</td>
                          <td className="px-5 py-3 text-right text-xs text-slate-400">{formatDate(p.lastRunAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Prompt × 模型 */}
            <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-4">
                <Cpu className="h-4 w-4 text-blue-600" />
                <h2 className="text-sm font-bold text-slate-900">Prompt 在各模型的效果</h2>
                <span className="text-xs text-slate-400">对比同一 Prompt 在不同模型上的准确率</span>
              </div>
              {promptModelGroups.length === 0 ? (
                <div className="px-5 py-8 text-center text-sm text-slate-400">暂无已完成的运行记录</div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {promptModelGroups.map((g) => (
                    <div key={g.promptId} className="px-5 py-4">
                      <div className="mb-3 flex items-baseline gap-2">
                        <span className="font-semibold text-slate-900">{g.promptName}</span>
                        {g.groupName ? <span className="text-xs text-slate-400">{g.groupName}</span> : null}
                        <span className="text-xs text-slate-400">· {g.rows.length} 个模型</span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-sm">
                          <thead>
                            <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                              <th className="py-2 pr-4">模型</th>
                              <th className="py-2 pr-4">准确率</th>
                              <th className="py-2 pr-4 text-right">命中</th>
                              <th className="py-2 pr-4 text-right">未命中</th>
                              <th className="py-2 pr-4 text-right">异常</th>
                              <th className="py-2 pr-4 text-right">运行</th>
                              <th className="py-2 text-right">最近运行</th>
                            </tr>
                          </thead>
                          <tbody>
                            {g.rows.map((m) => (
                              <tr key={`${m.provider}:${m.model}`} className="border-b border-slate-50 last:border-0">
                                <td className="py-2 pr-4">
                                  <span className="font-medium text-slate-800">{m.model}</span>
                                  <span className="ml-2 text-xs text-slate-400">{providerLabel(m.provider)}</span>
                                </td>
                                <td className="py-2 pr-4"><AccuracyBar value={m.accuracy} /></td>
                                <td className="py-2 pr-4 text-right font-semibold text-emerald-600 tabular-nums">{m.matched}</td>
                                <td className="py-2 pr-4 text-right font-semibold text-rose-600 tabular-nums">{m.mismatched}</td>
                                <td className="py-2 pr-4 text-right text-slate-400 tabular-nums">{m.parseFailed + m.apiFailed}</td>
                                <td className="py-2 pr-4 text-right text-slate-500 tabular-nums">{m.runCount}</td>
                                <td className="py-2 text-right text-xs text-slate-400">{formatDate(m.lastRunAt)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* 按模型 */}
            <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-4">
                <Cpu className="h-4 w-4 text-violet-600" />
                <h2 className="text-sm font-bold text-slate-900">按模型汇总</h2>
                <span className="text-xs text-slate-400">共 {data.models.length} 个</span>
              </div>
              {data.models.length === 0 ? (
                <div className="px-5 py-8 text-center text-sm text-slate-400">暂无已完成的运行记录</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                        <th className="px-5 py-3">模型</th>
                        <th className="px-5 py-3">准确率</th>
                        <th className="px-5 py-3 text-right">命中</th>
                        <th className="px-5 py-3 text-right">未命中</th>
                        <th className="px-5 py-3 text-right">异常</th>
                        <th className="px-5 py-3 text-right">运行 / Prompt</th>
                        <th className="px-5 py-3 text-right">最近运行</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...data.models].sort((a, b) => compareByRecency(a.lastRunAt, b.lastRunAt)).map((m) => (
                        <tr key={`${m.provider}:${m.model}`} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                          <td className="px-5 py-3">
                            <div className="font-semibold text-slate-900">{m.model}</div>
                            <div className="text-xs text-slate-400">{providerLabel(m.provider)}</div>
                          </td>
                          <td className="px-5 py-3"><AccuracyBar value={m.accuracy} /></td>
                          <td className="px-5 py-3 text-right font-semibold text-emerald-600 tabular-nums">{m.matched}</td>
                          <td className="px-5 py-3 text-right font-semibold text-rose-600 tabular-nums">{m.mismatched}</td>
                          <td className="px-5 py-3 text-right text-slate-400 tabular-nums">{m.parseFailed + m.apiFailed}</td>
                          <td className="px-5 py-3 text-right text-slate-500 tabular-nums">{m.runCount} / {m.promptCount}</td>
                          <td className="px-5 py-3 text-right text-xs text-slate-400">{formatDate(m.lastRunAt)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* 按 case */}
            <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-4">
                <ListChecks className="h-4 w-4 text-blue-600" />
                <h2 className="text-sm font-bold text-slate-900">Case 分析</h2>
                <span className="text-xs text-slate-400">共 {data.cases.length} 个 case · 显示 {filteredCases.length}</span>
                <div className="ml-auto flex items-center gap-1 rounded-lg bg-slate-100 p-1 text-xs font-semibold">
                  <button
                    onClick={() => setCaseFilter('all')}
                    className={`rounded-md px-3 py-1 ${caseFilter === 'all' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}
                  >全部</button>
                  <button
                    onClick={() => setCaseFilter('problem')}
                    className={`rounded-md px-3 py-1 ${caseFilter === 'problem' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}
                  >仅问题 case</button>
                </div>
              </div>
              {filteredCases.length === 0 ? (
                <div className="px-5 py-8 text-center text-sm text-slate-400">暂无数据</div>
              ) : (
                <div className="max-h-[560px] overflow-auto">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-white">
                      <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                        <th className="px-5 py-3">Case</th>
                        <th className="px-5 py-3">正确标签</th>
                        <th className="px-5 py-3">准确率</th>
                        <th className="px-5 py-3 text-right">命中</th>
                        <th className="px-5 py-3 text-right">未命中</th>
                        <th className="px-5 py-3 text-right">异常</th>
                        <th className="px-5 py-3 text-right">测试次数</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredCases.map((c) => (
                        <tr key={c.caseId} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                          <td className="px-5 py-3 font-mono text-xs font-semibold text-slate-900">{c.caseId}</td>
                          <td className="px-5 py-3">
                            {c.expectedLabel ? (
                              <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-bold ${c.expectedLabel === 'goodcase' ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200' : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200'}`}>{c.expectedLabel}</span>
                            ) : <span className="text-xs text-slate-300">-</span>}
                          </td>
                          <td className="px-5 py-3"><AccuracyBar value={c.accuracy} /></td>
                          <td className="px-5 py-3 text-right font-semibold text-emerald-600 tabular-nums">{c.matched}</td>
                          <td className="px-5 py-3 text-right font-semibold text-rose-600 tabular-nums">{c.mismatched}</td>
                          <td className="px-5 py-3 text-right text-slate-400 tabular-nums">{c.parseFailed + c.apiFailed}</td>
                          <td className="px-5 py-3 text-right text-slate-500 tabular-nums">{c.attempts}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        ) : null}
      </main>
    </div>
  );
}
