'use client';

import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Clock, ExternalLink, Filter, RefreshCcw, Trash2, X } from 'lucide-react';
import { AppSidebar } from '@/components/AppSidebar';
import ConfirmDialog from '@/components/ConfirmDialog';

type Run = {
  id: string;
  promptName?: string;
  promptGroupName?: string | null;
  promptVersionId: string | null;
  matrixBatchId?: string | null;
  batchKey?: string;
  batchRunCount?: number;
  batchPromptCount?: number;
  batchModelCount?: number;
  batchActualCases?: number;
  batchMatchedCases?: number;
  batchStartedAt?: string;
  batchFinishedAt?: string | null;
  datasetName?: string;
  versionName?: string | null;
  provider: 'claude' | 'codex';
  model: string;
  runScope: string;
  concurrency: number;
  retryCount: number;
  status: string;
  totalCases: number;
  testableCases: number;
  actualRunCases: number;
  matchedCases: number;
  mismatchedCases: number;
  parseFailedCases: number;
  apiFailedCases: number;
  skippedCases: number;
  accuracy: number | null;
  startedAt: string;
  finishedAt: string | null;
};

type RunBatch = {
  key: string;
  runs: Run[];
  startedAt: string;
  finishedAt: string | null;
  datasetName: string;
  status: string;
  actualRunCases: number;
  matchedCases: number;
  accuracy: number | null;
  prompts: string[];
  models: Array<{ key: string; provider: Run['provider']; model: string }>;
};

function Badge({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'purple' }) {
  const cls = {
    slate: 'bg-slate-100 text-slate-700',
    green: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
    red: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
    amber: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
    blue: 'bg-blue-50 text-blue-700 ring-1 ring-blue-200',
    purple: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200',
  }[tone];
  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${cls}`}>{children}</span>;
}

function formatAccuracy(value: number | null | undefined) {
  if (value === null || value === undefined || Number.isNaN(value)) return '-';
  return `${Math.round(value * 1000) / 10}%`;
}

function formatDate(value: string | null | undefined) {
  if (!value) return '-';
  return new Date(value).toLocaleString('zh-CN');
}

// 后端返回的 startedAt/finishedAt 是 Date.toString() 格式（如 "Tue Aug 11 2026 ..."，以星期几开头），
// 不能直接用字符串比较排序（会按 "Fri"<"Mon"<"Tue" 的字母序排，导致时间倒序错乱）。
// 统一转成时间戳数值再比较。
function timeValue(value: string | null | undefined): number {
  if (!value) return 0;
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? 0 : t;
}

function modelName(run: Pick<Run, 'provider' | 'model'>) {
  return `${run.provider === 'claude' ? 'Claude' : 'Codex'} · ${run.model.replace(/^anthropic-/, '').replace(/^openai-/, '')}`;
}

function buildBatch(runs: Run[]): RunBatch {
  const sorted = [...runs].sort((a, b) => timeValue(b.startedAt) - timeValue(a.startedAt));
  const prompts = Array.from(new Set(sorted.map((run) => run.promptName || '-')));
  const models = Array.from(new Map(sorted.map((run) => [`${run.provider}:${run.model}`, { key: `${run.provider}:${run.model}`, provider: run.provider, model: run.model }])).values());
  const actualRunCases = sorted.reduce((sum, run) => sum + run.actualRunCases, 0);
  const matchedCases = sorted.reduce((sum, run) => sum + run.matchedCases, 0);
  return {
    key: sorted[0]?.batchKey || sorted[0]?.matrixBatchId || sorted[0]?.id || '',
    runs: sorted,
    startedAt: sorted.reduce((min, run) => (timeValue(run.startedAt) < timeValue(min) ? run.startedAt : min), sorted[0]?.startedAt || ''),
    finishedAt: sorted.every((run) => run.finishedAt) ? sorted.reduce<string | null>((max, run) => (!max || (run.finishedAt && timeValue(run.finishedAt) > timeValue(max)) ? run.finishedAt : max), sorted[0]?.finishedAt || null) : null,
    datasetName: sorted[0]?.datasetName || '-',
    status: sorted.some((run) => run.status === 'running' || run.status === 'pending') ? 'running' : sorted.some((run) => run.status === 'failed') ? 'failed' : 'completed',
    actualRunCases,
    matchedCases,
    accuracy: actualRunCases > 0 ? matchedCases / actualRunCases : null,
    prompts,
    models,
  };
}

export default function RunsPage() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [providerFilter, setProviderFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [promptFilter, setPromptFilter] = useState('');
  const [datasetScopeName, setDatasetScopeName] = useState('');
  const [deletingKey, setDeletingKey] = useState('');
  const [pendingBatch, setPendingBatch] = useState<RunBatch | null>(null);

  async function loadRuns() {
    setLoading(true);
    setMessage('');
    try {
      const datasetId = new URLSearchParams(window.location.search).get('datasetId');
      const response = await fetch(datasetId ? `/api/runs?datasetId=${datasetId}` : '/api/runs');
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '加载运行历史失败');
      setRuns(data.runs || []);
      setDatasetScopeName(datasetId && data.runs?.[0]?.datasetName ? data.runs[0].datasetName : '');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '加载运行历史失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadRuns(); }, []);

  function deleteBatch(batch: RunBatch) {
    setPendingBatch(batch);
  }

  async function confirmDeleteBatch() {
    const batch = pendingBatch;
    if (!batch) return;
    const isMatrix = batch.runs.length > 1;
    setDeletingKey(batch.key);
    setMessage('');
    try {
      const single = !isMatrix && batch.runs.length === 1;
      const endpoint = single ? `/api/runs/${batch.runs[0].id}` : `/api/run-batches/${batch.key}`;
      const response = await fetch(endpoint, { method: 'DELETE' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || '删除失败');
      const removedIds = new Set(batch.runs.map((run) => run.id));
      setRuns((prev) => prev.filter((run) => !removedIds.has(run.id)));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '删除失败');
    } finally {
      setDeletingKey('');
      setPendingBatch(null);
    }
  }

  const promptOptions = useMemo(() => {
    const names = new Set<string>();
    for (const run of runs) {
      if (run.promptName) names.add(run.promptName);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [runs]);

  const filteredRuns = useMemo(() => runs.filter((run) => {
    if (providerFilter && run.provider !== providerFilter) return false;
    if (statusFilter && run.status !== statusFilter) return false;
    if (promptFilter && run.promptName !== promptFilter) return false;
    return true;
  }), [runs, providerFilter, statusFilter, promptFilter]);

  const batches = useMemo(() => {
    const grouped = new Map<string, Run[]>();
    for (const run of filteredRuns) {
      const key = run.batchKey || run.matrixBatchId || run.id;
      grouped.set(key, [...(grouped.get(key) || []), run]);
    }
    // 按批次内「最近一次运行」的时间倒序，确保近期运行的批次始终排在最上面
    const latestRunTime = (batch: RunBatch) => batch.runs.reduce((max, run) => Math.max(max, timeValue(run.startedAt)), 0);
    return Array.from(grouped.values()).map(buildBatch).sort((a, b) => latestRunTime(b) - latestRunTime(a));
  }, [filteredRuns]);

  const latest = runs[0];

  return <main className="flex min-h-screen bg-slate-100 text-slate-950">
    <AppSidebar />
    <section className="min-w-0 flex-1">
      <header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div>
            <div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-700"><BarChart3 className="h-4 w-4" />Run Results</div>
            <h1 className="text-2xl font-bold tracking-tight">运行结果</h1>
            <p className="mt-1 text-sm text-slate-500">{datasetScopeName ? `当前只展示 Dataset「${datasetScopeName}」的历史评测。` : '按运行批次展示 Prompt × Model 评测结果，同一批次自动聚合成矩阵对比。'}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href="/workbench" className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">回到工作台</a>
            {datasetScopeName && <a href="/runs" className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">查看全部运行</a>}
            <button onClick={loadRuns} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white"><RefreshCcw className="h-4 w-4" />刷新</button>
          </div>
        </div>
      </header>

      <div className="px-5 py-5 md:px-8">
        {message && <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{message}</div>}

        <section className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">运行批次数</div><div className="mt-2 text-3xl font-bold">{batches.length}</div></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">单次 Run 数</div><div className="mt-2 text-3xl font-bold">{runs.length}</div></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">最近准确率</div><div className="mt-2 text-3xl font-bold">{formatAccuracy(latest?.accuracy ?? null)}</div></div>
          <div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">最近模型</div><div className="mt-2 truncate text-lg font-bold">{latest ? modelName(latest) : '-'}</div></div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex flex-col gap-4">
            <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
              <div><h2 className="font-bold">运行历史</h2><p className="text-sm text-slate-500">同一批次的多 Prompt / 多模型会放在一张矩阵里对比展示。</p></div>
              <div className="text-xs font-semibold text-slate-500">共 {batches.length} 个批次 · {filteredRuns.length}/{runs.length} 条运行</div>
            </div>
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2">
              <span className="inline-flex items-center gap-1.5 pl-1.5 pr-1 text-xs font-bold uppercase tracking-wide text-slate-500"><Filter className="h-3.5 w-3.5" />筛选</span>
              <label className="relative">
                <select value={providerFilter} onChange={(e) => setProviderFilter(e.target.value)} className="cursor-pointer appearance-none rounded-lg border border-slate-200 bg-white py-2 pl-3 pr-8 text-sm font-semibold text-slate-700 shadow-sm outline-none transition hover:border-blue-300 focus:border-blue-400 focus:ring-2 focus:ring-blue-100"><option value="">全部 Provider</option><option value="claude">Claude</option><option value="codex">Codex</option></select>
                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400">▾</span>
              </label>
              <label className="relative">
                <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="cursor-pointer appearance-none rounded-lg border border-slate-200 bg-white py-2 pl-3 pr-8 text-sm font-semibold text-slate-700 shadow-sm outline-none transition hover:border-blue-300 focus:border-blue-400 focus:ring-2 focus:ring-blue-100"><option value="">全部状态</option><option value="completed">completed</option><option value="failed">failed</option><option value="running">running</option><option value="cancelled">cancelled</option></select>
                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400">▾</span>
              </label>
              <label className="relative">
                <select value={promptFilter} onChange={(e) => setPromptFilter(e.target.value)} className="max-w-[240px] cursor-pointer appearance-none truncate rounded-lg border border-slate-200 bg-white py-2 pl-3 pr-8 text-sm font-semibold text-slate-700 shadow-sm outline-none transition hover:border-blue-300 focus:border-blue-400 focus:ring-2 focus:ring-blue-100"><option value="">全部 Prompt</option>{promptOptions.map((name) => <option key={name} value={name}>{name}</option>)}</select>
                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400">▾</span>
              </label>
              {(providerFilter || statusFilter || promptFilter) && (
                <button type="button" onClick={() => { setProviderFilter(''); setStatusFilter(''); setPromptFilter(''); }} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-2 text-xs font-bold text-slate-500 transition hover:bg-slate-200 hover:text-slate-700"><X className="h-3.5 w-3.5" />清除筛选</button>
              )}
            </div>
          </div>

          <div className="space-y-4">
            {batches.map((batch) => {
              const isMatrix = batch.runs.length > 1;
              return <article key={batch.key} className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
                <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
                  <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={isMatrix ? 'purple' : 'slate'}>{isMatrix ? '矩阵批次' : '单次运行'}</Badge>
                        <Badge tone={batch.status === 'completed' ? 'green' : batch.status === 'running' ? 'amber' : 'red'}>{batch.status}</Badge>
                        <span className="text-xs font-semibold text-slate-500">{batch.datasetName}</span>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
                        <span className="inline-flex items-center gap-1"><Clock className="h-4 w-4 text-slate-400" />{formatDate(batch.startedAt)}</span>
                        <span>{batch.prompts.length} 个 Prompt × {batch.models.length} 个模型</span>
                        <span>{batch.matchedCases} / {batch.actualRunCases} 命中</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-4">
                      <div className="text-left xl:text-right">
                        <div className="text-xs font-bold text-slate-500">批次准确率</div>
                        <div className="text-2xl font-black text-slate-950">{formatAccuracy(batch.accuracy)}</div>
                      </div>
                      <button
                        onClick={() => deleteBatch(batch)}
                        disabled={deletingKey === batch.key}
                        title="删除记录"
                        className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-white px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <Trash2 className="h-4 w-4" />{deletingKey === batch.key ? '删除中' : '删除'}
                      </button>
                    </div>
                  </div>
                </div>

                {isMatrix ? <div className="overflow-x-auto p-4">
                  <table className="min-w-full border-separate border-spacing-0 text-sm">
                    <thead><tr><th className="sticky left-0 z-10 border-b border-slate-200 bg-white px-3 py-3 text-left text-xs font-bold uppercase text-slate-500">Prompt / Model</th>{batch.models.map((item) => <th key={item.key} className="border-b border-slate-200 px-3 py-3 text-left text-xs font-bold uppercase text-slate-500"><Badge tone={item.provider === 'claude' ? 'blue' : 'amber'}>{item.provider}</Badge><div className="mt-1 max-w-48 truncate normal-case text-slate-700">{item.model}</div></th>)}</tr></thead>
                    <tbody>{batch.prompts.map((promptName) => <tr key={promptName} className="border-t border-slate-100"><td className="sticky left-0 z-10 max-w-64 border-b border-slate-100 bg-white px-3 py-3 font-bold text-slate-900">{promptName}</td>{batch.models.map((item) => {
                      const run = batch.runs.find((candidate) => (candidate.promptName || '-') === promptName && `${candidate.provider}:${candidate.model}` === item.key);
                      return <td key={item.key} className="min-w-48 border-b border-slate-100 px-3 py-3">{run ? <div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><div className="flex items-center justify-between gap-2"><span className={`text-lg font-black ${(run.accuracy ?? 0) >= 0.8 ? 'text-emerald-700' : (run.accuracy ?? 0) >= 0.6 ? 'text-amber-700' : 'text-rose-700'}`}>{formatAccuracy(run.accuracy)}</span><Badge tone={run.status === 'completed' ? 'green' : run.status === 'running' ? 'amber' : 'red'}>{run.status}</Badge></div><div className="mt-1 text-xs text-slate-500">{run.matchedCases}/{run.actualRunCases} 命中 · 异常 {run.parseFailedCases + run.apiFailedCases}</div><a href={`/runs/${run.id}`} className="mt-2 inline-flex items-center gap-1 text-xs font-bold text-blue-700">查看详情<ExternalLink className="h-3 w-3" /></a></div> : <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-3 text-xs font-semibold text-slate-400">未运行</div>}</td>;
                    })}</tr>)}</tbody>
                  </table>
                </div> : <div className="p-4">
                  {batch.runs.map((run) => <div key={run.id} className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 md:grid-cols-[1fr_1fr_160px_120px] md:items-center">
                    <div><div className="text-xs font-bold text-slate-500">Prompt</div><div className="mt-1 font-bold">{run.promptName || '-'}</div><div className="mt-1"><Badge tone="blue">{run.promptGroupName || '未分组'}</Badge></div></div>
                    <div><div className="text-xs font-bold text-slate-500">模型</div><div className="mt-1 font-semibold">{modelName(run)}</div><div className="mt-1 text-xs text-slate-500">并发 {run.concurrency} / 重试 {run.retryCount}</div></div>
                    <div><div className="text-xs font-bold text-slate-500">准确率</div><div className="mt-1 text-2xl font-black">{formatAccuracy(run.accuracy)}</div><div className="text-xs text-slate-500">{run.matchedCases}/{run.actualRunCases} 命中</div></div>
                    <a href={`/runs/${run.id}`} className="inline-flex items-center justify-center gap-1 rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white">查看详情<ExternalLink className="h-3 w-3" /></a>
                  </div>)}
                </div>}
              </article>;
            })}
            {!loading && batches.length === 0 && <div className="p-10 text-center text-sm text-slate-500">暂无运行结果。请先在工作台执行一次评测。</div>}
            {loading && <div className="p-10 text-center text-sm text-slate-500">加载中...</div>}
          </div>
        </section>
      </div>
      <ConfirmDialog
        open={!!pendingBatch}
        title="删除运行记录"
        message={pendingBatch && pendingBatch.runs.length > 1
          ? <>确认删除该批次的 <span className="font-semibold text-slate-900">{pendingBatch.runs.length}</span> 条运行记录？</>
          : <>确认删除这条运行记录？</>}
        detail="此操作不可恢复。"
        loading={!!deletingKey}
        onConfirm={confirmDeleteBatch}
        onCancel={() => { if (!deletingKey) setPendingBatch(null); }}
      />
    </section>
  </main>;
}
