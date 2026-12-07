'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { RefreshCcw, Layers, ExternalLink, ChevronDown, ChevronRight, Trash2, Grid3x3, Rows3, UserRound, Pencil, Check, X, Plus, Flag, Pin, Loader2, Download } from 'lucide-react';
import { AppSidebar } from '@/components/AppSidebar';
import { CaseDimensionMatrix } from '@/components/CaseDimensionMatrix';
import { cachedGet } from '@/lib/client-cache';
import { Select } from '@/components/Select';
import ConfirmDialog from '@/components/ConfirmDialog';
import AppendModal from '@/components/AppendModal';
import { useCurrentUser } from '@/lib/use-current-user';
import { downloadCaseIdsCsv } from '@/lib/download-case-ids';

// 「运行批次」下拉的「全部批次」选项值
const ALL_BATCHES = '__all__';

// 每页条数选项（统一 Select 组件用）
const PAGE_SIZES = [20, 50, 100];

type RunRow = {
  runId: string;
  promptId: string;
  promptName: string;
  groupName: string | null;
  versionName?: string | null;
  model: string;
  status: 'completed' | 'cancelled' | 'running';
  /** 运行人登录名（历史 run 为空） */
  createdBy?: string | null;
  /** 运行人姓名（成员表 display_name；无则回退登录名） */
  creatorName?: string | null;
  matched: number;
  mismatched: number;
  /** 无法判断（-1）：评审跑通但信息不足 */
  undecided: number;
  /** 无法评测（/）：评审按标准明确判定「不可评测」 + 无可评对象（正式结论，不是失败） */
  unscorable: number;
  /** `/` 中评审明确判定「不可评测」的数 */
  judgeUnscorable: number;
  /** `/` 中评判对象为空（生成模型无输出 / case 无原始回复）的数 */
  noEvalTarget: number;
  /** 运行失败（!）：模型调用失败 + 评审无输出 + 解析失败（评测没有跑通，不是评审结论） */
  runFailed: number;
  /** `!` 中生成模型调用失败的数 */
  generatorApiFailed: number;
  /** `!` 中评测模型调用失败的数 */
  judgeApiFailed: number;
  /** `!` 中评审没有任何输出的数 */
  judgeEmptyOutput: number;
  /** `!` 中解析失败（评审有输出但解析不出判定码）的数 */
  parseFailed: number;
  actualCases: number;
  accuracy: number | null;
  manualMatched: number;
  manualMismatched: number;
  manualAccuracy: number | null;
  /** 人工核验后通过率：已核验 case 用人工结论、未核验沿用 AI 判定，再按 1/(1+0) 计算 */
  manualAdjustedPassRate: number | null;
  /** 参与人工核验后通过率的 case 数（分母） */
  manualAdjustedDecisive: number;
  /** 批次基准运行：追加评测（Judge / 裁判调优）统一克隆它的生成数据与人工标注 */
  isBaseline?: boolean;
  startedAt: string | null;
  finishedAt: string | null;
};

type Batch = {
  batchKey: string;
  name: string | null;
  datasetId: string;
  datasetName: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  promptCount: number;
  modelCount: number;
  runCount: number;
  /** 当前登录用户是否置顶了该结果集（批次汇总卡片，个人偏好按用户隔离，互不冲突） */
  isPinned?: boolean;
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




function AccuracyBar({ run }: { run: RunRow }) {
  const { accuracy, matched, mismatched, undecided, unscorable, runFailed } = run;
  const total = matched + mismatched + undecided + unscorable + runFailed;
  if (total === 0) {
    return <span className="text-slate-300">-</span>;
  }
  
  const pct = (val: number) => (val / total) * 100;
  const tooltip = `通过: ${matched}\n不通过: ${mismatched}\n无法判断: ${undecided}\n无法评测: ${unscorable}\n运行失败: ${runFailed}`;
  
  return (
    <div className="group relative flex items-center gap-2 justify-end">
      {/* 纯 CSS 悬浮气泡 */}
      <div className="pointer-events-none absolute bottom-full right-0 z-50 mb-2 w-max opacity-0 transition-opacity group-hover:opacity-100">
        <div className="rounded-lg bg-zinc-900 px-3 py-2 text-xs leading-relaxed text-white shadow-lg whitespace-pre-line text-left">
          {tooltip}
        </div>
        <div className="absolute right-6 top-full border-4 border-transparent border-t-zinc-900" />
      </div>

      <div className="flex h-1.5 w-24 overflow-hidden rounded-full bg-slate-100">
        {matched > 0 && <div className="h-full bg-emerald-500" style={{ width: `${pct(matched)}%` }} />}
        {mismatched > 0 && <div className="h-full bg-rose-500" style={{ width: `${pct(mismatched)}%` }} />}
        {undecided > 0 && <div className="h-full bg-amber-400" style={{ width: `${pct(undecided)}%` }} />}
        {unscorable > 0 && <div className="h-full bg-slate-400" style={{ width: `${pct(unscorable)}%` }} />}
        {runFailed > 0 && <div className="h-full bg-violet-500" style={{ width: `${pct(runFailed)}%` }} />}
      </div>
      <span className={`w-12 text-right text-xs font-bold tabular-nums ${accuracyTone(accuracy)}`}>
        {formatAccuracy(accuracy)}
      </span>
    </div>
  );
}

export default function AnalyticsPage() {
  const { member } = useCurrentUser();
  const [onlyMine, setOnlyMine] = useState(true); // 默认勾选，仅看我的
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [datasetId, setDatasetId] = useState<string>('');
  const [promptId, setPromptId] = useState<string>('');
  const [model, setModel] = useState<string>(''); // 模型 ID
  // 当前查看的批次：null=默认（最新批次），ALL_BATCHES=全部，其余为具体 batchKey
  const [batchView, setBatchView] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingBatch, setPendingBatch] = useState<Batch | null>(null);
  // 待删除的单条运行结果（批次内某一行）：与整批删除共用 ConfirmDialog，先设置谁就删谁
  const [pendingRun, setPendingRun] = useState<RunRow | null>(null);
  const [appendBatch, setAppendBatch] = useState<Batch | null>(null);
  const [deletingKey, setDeletingKey] = useState('');
  const [pageSize, setPageSize] = useState(20);
  const [page, setPage] = useState(1);
  // ?view=problems：左侧导航「问题 Case」入口，默认只看有问题的 case
  const [problemsOnly, setProblemsOnly] = useState(false);

  // 初始若带 ?datasetId= 则限定 Dataset 范围（沿用运行结果页的跳转能力）
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const scoped = params.get('datasetId');
    if (scoped) setDatasetId(scoped);
    setProblemsOnly(params.get('view') === 'problems');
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
    const set = new Set<string>();
    for (const b of data.batches) for (const r of b.runs) set.add(r.model);
    return Array.from(set).sort((a, b) => a.localeCompare(b)).map((id) => ({ key: id, model: id }));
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

  // 置顶切换后的本地覆盖值（batchKey -> pinned）：请求成功后立即生效，服务端刷新前接管排序与徽标
  const [localBatchPins, setLocalBatchPins] = useState<Map<string, boolean>>(new Map());

  const allBatches = useMemo(() => {
    let bs = (data?.batches ?? []).map((b) =>
      localBatchPins.has(b.batchKey) ? { ...b, isPinned: localBatchPins.get(b.batchKey) } : b
    );
    if (onlyMine && member) {
      bs = bs.filter(b => b.runs.some(r => r.createdBy === member.userId || (r.creatorName && r.creatorName === member.displayName)));
    }
    // 当前用户置顶的结果集（批次汇总卡片）永远排最前，其余按后端给的时间倒序
    bs = [...bs].sort((a, b) => {
      const pa = a.isPinned ? 0 : 1;
      const pb = b.isPinned ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return 0; // 保持后端顺序（同组内稳定）
    });
    return bs;
  }, [data, onlyMine, member, localBatchPins]);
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

  const hasFilter = Boolean(datasetId || promptId || model || problemsOnly || (batchView && batchView !== ALL_BATCHES) || !onlyMine);
  function clearFilters() {
    setDatasetId('');
    setPromptId('');
    setModel('');
    setBatchView(null);
    setOnlyMine(true);
    if (problemsOnly) {
      setProblemsOnly(false);
      // 清掉 URL 上的 view=problems，保证刷新后不回到「只看问题」
      if (typeof window !== 'undefined') window.history.replaceState(null, '', '/analytics');
    }
  }

  // 删除入口二选一：pendingRun = 删批次内某一条运行结果；pendingBatch = 删整批。
  // 同一时间只会有一个非空（各自按钮先设置待删对象再弹确认）。
  const deletingRun = !!pendingRun;
  const deleteTarget = pendingRun
    ? { endpoint: `/api/runs/${pendingRun.runId}`, key: pendingRun.runId, batchKey: null as string | null, count: 1 }
    : pendingBatch
      ? { endpoint: `/api/run-batches/${pendingBatch.batchKey}`, key: pendingBatch.batchKey, batchKey: pendingBatch.batchKey as string | null, count: pendingBatch.runs.length }
      : null;

  async function confirmDelete() {
    const target = deleteTarget;
    if (!target) return;
    setDeletingKey(target.key);
    setError(null);
    try {
      const res = await fetch(target.endpoint, { method: 'DELETE' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || '删除失败');
      // 若删的正是当前查看的批次（含批次只剩一条被删光的情况），回退到默认（最新批次）
      if (target.batchKey && batchView === target.batchKey) setBatchView(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : '删除失败');
    } finally {
      setDeletingKey('');
      setPendingBatch(null);
      setPendingRun(null);
    }
  }

  return (
    <main className="flex min-h-screen bg-slate-100 text-slate-950">
      <AppSidebar />
      <section className="min-w-0 flex-1">
        <header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <h1 className="text-2xl font-bold tracking-tight">结果汇总</h1>
            </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 whitespace-nowrap text-sm font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={onlyMine}
                onChange={(e) => setOnlyMine(e.target.checked)}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              仅看我的
            </label>
            <div className="w-px h-4 bg-slate-300 mx-1" />
            <Select
              value={datasetId}
              onChange={setDatasetId}
              className="w-44"
              placeholder="全部 Dataset"
              options={[{ value: '', label: '全部 Dataset' }, ...datasets.map((d) => ({ value: d.id, label: d.name }))]}
            />
            <Select
              value={promptId}
              onChange={setPromptId}
              className="w-56"
              placeholder="全部 Prompt"
              options={[{ value: '', label: '全部 Prompt' }, ...promptSelectOptions.map((p) => ({ value: p.id, label: p.name }))]}
            />
            <Select
              value={model}
              onChange={setModel}
              className="w-56"
              placeholder="全部模型"
              options={[{ value: '', label: '全部模型' }, ...modelSelectOptions.map((m) => ({ value: m.key, label: m.model }))]}
            />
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
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCcw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> 刷新
            </button>
          </div>
          </div>
        </header>

        <div className="px-5 py-5 md:px-8">
        {error ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm font-semibold text-rose-700">{error}</div>
        ) : null}

        {loading && !data ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-400">加载中…</div>
        ) : null}

        {data && allBatches.length === 0 && !loading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-400">暂无已完成的运行批次</div>
        ) : null}

        {data && visibleBatches.length > 0 ? (
          <div className="space-y-6">
            {pagedBatches.map((b, i) => (
              <BatchCard key={b.batchKey} batch={b} defaultCollapsed={i > 0} deleting={deletingKey === b.batchKey} onDelete={() => setPendingBatch(b)} onDeleteRun={(run) => setPendingRun(run)} onRenameSuccess={load} onAppendClick={setAppendBatch} promptId={promptId} model={model} problemsOnly={problemsOnly} onBaselineChange={load} onPinChange={(batchKey, pinned) => {
                setLocalBatchPins((prev) => {
                  const next = new Map(prev);
                  next.set(batchKey, pinned);
                  return next;
                });
              }} />
            ))}
            <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm text-slate-600 shadow-sm sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2">
                <span className="text-slate-500">每页</span>
                <Select
                  value={String(pageSize)}
                  onChange={(v) => setPageSize(Number(v))}
                  className="w-20"
                  size="sm"
                  options={PAGE_SIZES.map((n) => ({ value: String(n), label: String(n) }))}
                />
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
        </div>
      </section>

      <ConfirmDialog
        open={!!deleteTarget}
        title="删除运行记录"
        message={pendingRun ? (
          <>确认删除 <span className="font-semibold text-slate-900">{pendingRun.promptName}</span> 在 <span className="font-semibold text-slate-900">{pendingRun.model}</span> 上的这条运行结果？</>
        ) : pendingBatch && pendingBatch.runs.length > 1 ? (
          <>确认删除该批次的 <span className="font-semibold text-slate-900">{pendingBatch.runs.length}</span> 条运行记录？</>
        ) : (
          <>确认删除这条运行记录？</>
        )}
        detail="此操作不可恢复。"
        loading={!!deletingKey}
        onConfirm={confirmDelete}
        onCancel={() => { if (!deletingKey) { setPendingBatch(null); setPendingRun(null); } }}
      />

      <AppendModal
        open={!!appendBatch}
        onClose={() => setAppendBatch(null)}
        batchKey={appendBatch ? appendBatch.batchKey : ''}
        datasetId={appendBatch ? appendBatch.datasetId : ''}
        onSuccess={load}
      />
    </main>
  );
}

// 结果构成：两步评测（生成 → 评审）下按五态判定码 1 / 0 / -1 / / / ! 展示明细构成。
// `/` 无法评测 = 评审按标准无法评测（评审判定 / 无可评对象），是正式结论；
// `!` 运行失败 = 调用失败 / 评审无输出 / 解析失败，评测没有跑通。两者分开，各自再按原因拆开。
type Segment = { label: string; value: number; cls: string; text: string };

function unscorableBreakdown(run: RunRow): Segment[] {
  return [
    { label: '/ · 评审判定无法评测', value: run.judgeUnscorable || 0, cls: 'bg-slate-400', text: 'text-slate-600' },
    { label: '/ · 无可评对象', value: run.noEvalTarget || 0, cls: 'bg-slate-300', text: 'text-slate-600' },
  ].filter((s) => s.value > 0);
}

function runFailedBreakdown(run: RunRow): Segment[] {
  return [
    { label: '! · 生成模型调用失败', value: run.generatorApiFailed || 0, cls: 'bg-violet-500', text: 'text-violet-700' },
    { label: '! · 评测模型调用失败', value: run.judgeApiFailed || 0, cls: 'bg-violet-400', text: 'text-violet-700' },
    { label: '! · 评审无输出', value: run.judgeEmptyOutput || 0, cls: 'bg-violet-300', text: 'text-violet-700' },
    { label: '! · 解析失败', value: run.parseFailed, cls: 'bg-violet-200', text: 'text-violet-700' },
  ].filter((s) => s.value > 0);
}

/** `/` 桶的悬浮说明：按原因逐项列出（全为 0 时返回空） */
function unscorableTitle(run: RunRow): string {
  return unscorableBreakdown(run).map((s) => `${s.label.slice(4)} ${s.value}`).join(' / ');
}

/** `!` 桶的悬浮说明：按原因逐项列出（全为 0 时返回空） */
function runFailedTitle(run: RunRow): string {
  return runFailedBreakdown(run).map((s) => `${s.label.slice(4)} ${s.value}`).join(' / ');
}

function ResultBreakdown({ run }: { run: RunRow }) {
  const total = run.matched + run.mismatched + run.undecided + run.unscorable + run.runFailed;
  if (total === 0) {
    return <div className="text-xs text-slate-400">该次运行没有可统计的评测明细。</div>;
  }
  // 只展示五个判定码的一级分布；`/`、`!` 下的二级原因分类不再平铺（悬浮表头对应列仍可看原因明细）
  const segs = [
    { label: '通过', value: run.matched, cls: 'bg-emerald-500', text: 'text-emerald-600' },
    { label: '不通过', value: run.mismatched, cls: 'bg-rose-500', text: 'text-rose-600' },
    { label: '无法判断', value: run.undecided, cls: 'bg-amber-400', text: 'text-amber-600' },
    { label: '无法评测', value: run.unscorable, cls: 'bg-slate-400', text: 'text-slate-600' },
    { label: '运行失败', value: run.runFailed, cls: 'bg-violet-500', text: 'text-violet-700' },
  ].filter((s) => s.value > 0);
  return (
    <div className="flex flex-wrap items-start gap-5">
      <div className="w-64">
        <div className="flex h-2.5 w-full rounded-full bg-slate-100">
          {segs.map((s) => (
            <div key={s.label} className={`group relative ${s.cls} ${segs.length === 1 ? 'rounded-full' : ''} ${segs.length > 1 && s === segs[0] ? 'rounded-l-full' : ''} ${segs.length > 1 && s === segs[segs.length - 1] ? 'rounded-r-full' : ''}`} style={{ width: `${(s.value / total) * 100}%` }}>
              <div className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 z-50 mb-2 w-max opacity-0 transition-opacity group-hover:opacity-100">
                <div className="rounded-lg bg-zinc-900 px-3 py-2 text-xs text-white shadow-lg">
                  {s.label}: {s.value}
                </div>
                <div className="absolute left-1/2 top-full -translate-x-1/2 border-4 border-transparent border-t-zinc-900" />
              </div>
            </div>
          ))}
        </div>
        <div className="mt-2 text-xs text-slate-400">共 {total} 条评测明细</div>
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs text-slate-500">
        {segs.map((s) => (
          <div key={s.label}>
            {s.label} <b className={`tabular-nums ${s.text}`}>{s.value}</b>
            <span className="ml-1 text-slate-400">({Math.round((s.value / total) * 100)}%)</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// 单个批次卡片：批次头 + 两种视图
// - 按 Case（默认）：单个 case 为行，横向铺开各维度是否通过（回答「这个 case 在哪些维度上有问题」）
// - 按维度：维度（Prompt × 模型）为行，看该维度的整体通过率
function BatchCard({ batch, defaultCollapsed = false, deleting, onDelete, onDeleteRun, onRenameSuccess, onAppendClick, promptId = '', model = '', problemsOnly = false, onBaselineChange, onPinChange }: { batch: Batch; defaultCollapsed?: boolean; deleting: boolean; onDelete: () => void; onDeleteRun: (run: RunRow) => void; onRenameSuccess?: () => void; onAppendClick: (batch: Batch) => void; promptId?: string; model?: string; problemsOnly?: boolean; onBaselineChange?: () => void; onPinChange?: (batchKey: string, pinned: boolean) => void }) {
  const isMatrix = batch.runCount > 1;
  // 卡片内容可折叠：只有最新一个批次默认展开，其余批次默认收起
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [view, setView] = useState<'case' | 'dimension'>('dimension');

  const [isEditing, setIsEditing] = useState(false);
  const [newName, setNewName] = useState(batch.name || '');
  const [updatingName, setUpdatingName] = useState(false);
  const [downloadingCaseIds, setDownloadingCaseIds] = useState(false);

  async function downloadBatchCaseIds(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    if (downloadingCaseIds) return;
    setDownloadingCaseIds(true);
    try {
      const response = await fetch(`/api/run-batches/${encodeURIComponent(batch.batchKey)}/case-ids`);
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || '获取 case_id 失败');
      const ids = Array.isArray(data.caseIds) ? data.caseIds.map(String) : [];
      if (ids.length === 0) {
        alert('该任务没有可下载的 case_id');
        return;
      }
      downloadCaseIdsCsv(ids, `${batch.name || formatDate(batch.startedAt)}_${batch.datasetName || 'cases'}`);
    } catch (error) {
      alert(error instanceof Error ? error.message : '下载 case_id 失败');
    } finally {
      setDownloadingCaseIds(false);
    }
  }

  useEffect(() => {
    setNewName(batch.name || '');
  }, [batch.name]);

  const handleSaveName = async (e: React.FormEvent | React.MouseEvent) => {
    e.stopPropagation();
    setUpdatingName(true);
    try {
      const res = await fetch(`/api/run-batches/${batch.batchKey}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName })
      });
      if (!res.ok) throw new Error('重命名失败');
      setIsEditing(false);
      if (onRenameSuccess) onRenameSuccess();
    } catch (err) {
      alert(err instanceof Error ? err.message : '重命名失败');
    } finally {
      setUpdatingName(false);
    }
  };
  // 批次内 run：按「评测模型准确率」降序（未计算出准确率的排在最后），
  // 同准确率时再按 Prompt 名 / 版本 / 模型名。
  const rows = useMemo(() => {
    return [...batch.runs]
      .sort((a, b) => {
        const aa = a.manualAccuracy;
        const bb = b.manualAccuracy;
        if (aa != null && bb != null && aa !== bb) return bb - aa;
        // 只有一方有准确率：有值的排前面
        if (aa != null && bb == null) return -1;
        if (aa == null && bb != null) return 1;
        const p = comparePromptName(a.promptName, b.promptName);
        if (p !== 0) return p;
        // 同一 Prompt 单元内按版本号倒序（如 2.0 在 1.0 前）
        const va = promptVersionValue(a.versionName || '');
        const vb = promptVersionValue(b.versionName || '');
        if (va !== vb) return vb - va;
        return a.model.localeCompare(b.model);
      });
  }, [batch.runs]);
  // 单条运行结果默认折叠：列表只保留一行摘要，点开某条才展开它的结果构成
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const toggle = (runId: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(runId)) next.delete(runId);
      else next.add(runId);
      return next;
    });
  // 批次内是否全部展开 / 全部收起（方便一次性操作多条运行结果）
  const allOpen = rows.length > 0 && rows.every((r) => expanded.has(r.runId));
  const toggleAll = () =>
    setExpanded(allOpen ? new Set() : new Set(rows.map((r) => r.runId)));

  // 「按维度」「按 Case」视图统一行为：所有单条运行结果默认折叠，点击行才展开结果构成

  // 批次执行人：批次内所有 run 的运行人去重（历史 run 无运行人则不展示）
  const creators = useMemo(() => {
    const seen = new Set<string>();
    for (const r of rows) {
      const name = r.creatorName || r.createdBy;
      if (name) seen.add(name);
    }
    return Array.from(seen);
  }, [rows]);

  // 「设为基准」：把该 run 标记为批次基准，追加评测（Judge / 裁判调优）统一克隆它的生成数据
  const [settingBaseline, setSettingBaseline] = useState('');
  const handleSetBaseline = async (run: RunRow) => {
    if (settingBaseline) return;
    setSettingBaseline(run.runId);
    try {
      const res = await fetch(`/api/run-batches/${batch.batchKey}/baseline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ runId: run.runId })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '设置基准失败');
      onBaselineChange?.();
    } catch (err) {
      alert(err instanceof Error ? err.message : '设置基准失败');
    } finally {
      setSettingBaseline('');
    }
  };

  // 「置顶结果集」：当前用户把这个批次汇总卡片钉在列表最前（个人偏好，按用户隔离，互不冲突）。
  // 请求成功后通过 onPinChange 通知父组件更新本地覆盖值，排序与徽标立即生效；整页刷新会带回服务端权威值。
  const [pinning, setPinning] = useState(false);
  const handleTogglePin = async () => {
    if (pinning) return;
    setPinning(true);
    try {
      const res = await fetch(`/api/run-batches/${batch.batchKey}/pin`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '置顶失败');
      onPinChange?.(batch.batchKey, !!data.pinned);
    } catch (err) {
      alert(err instanceof Error ? err.message : '置顶失败');
    } finally {
      setPinning(false);
    }
  };

  // 操作列是 sticky 固定列（横向滚动时钉在右侧），背景必须不透明才能遮住底下滚过的内容；
  // 颜色还必须与行的实际底色一致，否则置顶卡片/展开行上会显出一条颜色不一样的竖条：
  // - 普通卡片：行 hover = slate-50/60 叠白 → #FBFCFD；展开行 = blue-50/30 叠白 → #FAFCFF
  // - 置顶卡片底色 = sky-50/40 叠在页面 slate-100 上 → 等效不透明色 #F1F7FB；
  //   其行 hover = slate-50/60 叠置顶底 → #F5F9FC；展开行 = blue-50/30 叠置顶底 → #F0F7FC
  const stickyBgBase = batch.isPinned ? 'bg-[#F1F7FB]' : 'bg-white';
  const stickyBgHover = batch.isPinned ? 'group-hover:bg-[#F5F9FC]' : 'group-hover:bg-[#FBFCFD]';
  const stickyBgExpanded = batch.isPinned ? 'bg-[#F0F7FC]' : 'bg-[#FAFCFF]';

  return (
    <section className={`rounded-xl border shadow-sm ${batch.isPinned ? 'border-sky-300 bg-sky-50/40' : 'border-slate-200 bg-white'}`}>
      <div className="relative flex flex-wrap md:flex-nowrap items-center justify-between gap-x-3 gap-y-2 border-b border-slate-100 px-5 py-4 w-full">
        {/* Left Side */}
        <div className="flex items-center gap-x-3 gap-y-1 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-expanded={!collapsed}
            aria-label={collapsed ? '展开该批次' : '收起该批次'}
            title={collapsed ? '展开' : '收起'}
            className="rounded-md p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <ChevronDown className={`h-4 w-4 transition-transform ${collapsed ? '-rotate-90' : ''}`} />
          </button>
          {/* 置顶结果集：个人偏好，按用户隔离。已置顶 = 蓝色实心图钉，未置顶 = 灰色（hover 显蓝色） */}
          <button
            type="button"
            onClick={handleTogglePin}
            disabled={pinning}
            title={batch.isPinned ? '取消置顶该结果集（仅影响你自己的视图，其他用户不受影响）' : '置顶该结果集：这张批次汇总卡片会排到列表最前（仅影响你自己的视图，其他用户不受影响）'}
            className={`rounded-md p-1 transition disabled:opacity-50 ${
              batch.isPinned
                ? 'bg-sky-100 text-sky-600 hover:bg-sky-200'
                : 'text-slate-400 hover:bg-sky-50 hover:text-sky-600'
            }`}
            aria-pressed={!!batch.isPinned}
            aria-label={batch.isPinned ? '取消置顶该结果集' : '置顶该结果集'}
          >
            {pinning ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Pin className={`h-4 w-4 ${batch.isPinned ? 'fill-current' : ''}`} />
            )}
          </button>
        <Layers className="h-4 w-4 text-blue-600" />
        {isEditing ? (
          <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs bg-white text-slate-900 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              placeholder="命名该批次..."
              autoFocus
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleSaveName(e);
                if (e.key === 'Escape') { setIsEditing(false); setNewName(batch.name || ''); }
              }}
            />
            <button
              onClick={handleSaveName}
              disabled={updatingName}
              className="rounded-lg border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-50 transition"
            >
              <Check className="h-3 w-3" />
            </button>
            <button
              onClick={() => { setIsEditing(false); setNewName(batch.name || ''); }}
              className="rounded-lg border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-50 transition"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-1.5 group/title">
            <button type="button" onClick={() => setCollapsed((v) => !v)} className="text-sm font-bold text-slate-900 hover:text-blue-600 transition text-left truncate" title={batch.name || formatDate(batch.startedAt)}>
              {batch.name || formatDate(batch.startedAt)}
            </button>
            {batch.name ? (
              <span className="text-xs text-slate-400 font-normal">{formatDate(batch.startedAt)}</span>
            ) : null}
            <button
                onClick={(e) => { e.stopPropagation(); setIsEditing(true); }}
                title="重命名"
                className="opacity-0 group-hover/title:opacity-100 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
              >
                <Pencil className="h-3 w-3" />
              </button>
          </div>
        )}
        <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-600">
          {isMatrix ? `矩阵批次 ${batch.promptCount}P × ${batch.modelCount}M` : '单次运行'}
        </span>
        {batch.isPinned ? (
          <span className="inline-flex items-center gap-0.5 rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-bold text-sky-700">置顶</span>
        ) : null}
        {batch.datasetName ? <span className="text-xs text-slate-400 truncate" title={batch.datasetName}>{batch.datasetName}</span> : null}
        </div>
        {/* 执行人与右侧操作按钮组 */}
        <div className="ml-auto inline-flex flex-wrap md:flex-nowrap items-center gap-4 shrink-0">
          {creators.length > 0 ? (
            <span className="inline-flex items-center gap-1 text-xs text-slate-400">
              <UserRound className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate max-w-[150px] lg:max-w-[250px]">
                {creators.join('、')}
              </span>
            </span>
          ) : null}
          <div className="inline-flex items-center gap-1.5 shrink-0">
          {isMatrix ? (
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setView('dimension');
                  if (collapsed) setCollapsed(false);
                }}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-bold transition ${view === 'dimension' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
              >
                <Rows3 className="h-3 w-3 shrink-0" />按维度
              </button>
              <button
                type="button"
                onClick={() => {
                  setView('case');
                  if (collapsed) setCollapsed(false);
                }}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-bold transition ${view === 'case' ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
              >
                <Grid3x3 className="h-3 w-3 shrink-0" />按 Case
              </button>
            </div>
          ) : null}
          <button
              type="button"
              onClick={downloadBatchCaseIds}
              disabled={downloadingCaseIds}
              title="下载该任务批次所有运行中的去重 case_id"
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 text-xs font-bold text-blue-700 transition hover:bg-blue-100 disabled:cursor-wait disabled:opacity-50 shrink-0"
            >
              {downloadingCaseIds ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
              {downloadingCaseIds ? '下载中' : '下载 case_id'}
          </button>
          <button
              onClick={() => onAppendClick(batch)}
              title="追加 Case、模型或 Prompt"
              className="inline-flex flex-row items-center gap-0.5 whitespace-nowrap shrink-0 min-w-[85px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-700 transition hover:bg-slate-50"
            >
              <Plus className="h-3 w-3 shrink-0" />追加评测
            </button>
          <button
              onClick={onDelete}
              disabled={deleting}
              title="删除整个批次记录"
              className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 text-xs font-bold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 shrink-0"
            >
              <Trash2 className="h-3 w-3 shrink-0" />{deleting ? '删除中' : '删除'}
            </button>
          </div>
        </div>
      </div>
      {collapsed ? null : view === 'case' ? (
        <div className="px-5 py-4">
          <CaseDimensionMatrix batchKey={batch.batchKey} datasetId={batch.datasetId} promptId={promptId} model={model} onlyProblemsDefault={problemsOnly} />
        </div>
      ) : (
      <div>
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-5 py-2">
          <span className="text-xs text-slate-400">单条运行结果默认收起，点击行展开结果构成</span>
          <button
            type="button"
            onClick={toggleAll}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            {allOpen ? '全部收起' : '全部展开'}
          </button>
        </div>
        <div className="thin-scrollbar overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
              <th className="w-8 px-2 py-3" />
              <th className="px-5 py-3">Prompt</th>
              <th className="px-5 py-3">模型</th>
              <th className="px-5 py-3">运行人</th>
              <th className="px-5 py-3 text-right">通过率 / 判定分布</th>
              <th className="px-5 py-3 text-right">评测模型准确率</th>
              <th className="px-5 py-3 text-right" title="人工核验后的真实通过率：已人工核验的 case 用核验结论作最终判定，未核验的沿用 AI 评审判定，再按 通过/(通过+不通过) 计算">人工核验后通过率</th>
              <th className="px-5 py-3 text-right">评测次数</th>
              <th className="px-5 py-3 text-center" title="基准运行 = 追加评测（Judge / 裁判调优）统一克隆它的生成数据与人工标注">基准</th>
              <th className={`sticky right-0 px-5 py-3 text-right shadow-[-4px_0_12px_rgba(0,0,0,0.05)] z-10 ${stickyBgBase}`}>操作</th>
            </tr>
          </thead>
          <tbody className="text-xs text-slate-700">
            {rows.map((r) => {
              const isOpen = expanded.has(r.runId);
              return (
                <React.Fragment key={r.runId}>
                  <tr
                    onClick={() => toggle(r.runId)}
                    className={`group cursor-pointer border-b border-slate-50 last:border-0 ${isOpen ? 'bg-blue-50/30' : 'hover:bg-slate-50/60'}`}
                  >
                    <td className="px-2 py-3 text-center">
                      <button
                        onClick={(e) => { e.stopPropagation(); toggle(r.runId); }}
                        className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        aria-expanded={isOpen}
                        aria-label={isOpen ? '收起结果构成' : '展开结果构成'}
                      >
                        {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                      </button>
                    </td>
                    <td className="px-5 py-3">
                      <div className="font-semibold text-slate-900">{r.promptName}</div>
                      {(r.versionName || r.groupName) ? <div className="text-xs text-slate-400">{[r.versionName, r.groupName].filter(Boolean).join(' · ')}</div> : null}
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-slate-800">{r.model}</span>
                        {r.status === 'running' && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-600 animate-pulse">
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-600"></span>
                            运行中
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-5 py-3">
                      {r.createdBy ? (
                        <span className="inline-flex items-center gap-1.5">
                          <UserRound className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span className="font-medium text-slate-700">{r.creatorName || r.createdBy}</span>
                        </span>
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      <AccuracyBar run={r} />
                    </td>
                    <td className="px-5 py-3 text-right">
                      {r.manualAccuracy !== null ? (
                        <div className="flex items-center justify-end" title="评测模型判定准确率（已核验 cases 一致率）">
                          <span className="rounded bg-blue-50 text-blue-600 font-semibold px-2 py-0.5 text-xs">{formatAccuracy(r.manualAccuracy)}</span>
                        </div>
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right">
                      {r.manualAdjustedDecisive > 0 ? (
                        <div
                          className="flex items-center justify-end gap-1"
                          title={`人工核验后通过率（分母 ${r.manualAdjustedDecisive} 个 case）：已人工核验的 case 用核验结论作最终判定，未核验的沿用 AI 评审判定`}
                        >
                          <span className={`font-semibold tabular-nums ${accuracyTone(r.manualAdjustedPassRate)}`}>{formatAccuracy(r.manualAdjustedPassRate)}</span>
                          {r.manualAccuracy !== null && (
                            <span className="rounded bg-emerald-50 px-1 py-0.5 text-[10px] font-bold text-emerald-600" title="该 run 已经过人工核验纠偏">核</span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-300">-</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right text-slate-500 tabular-nums">{r.actualCases}</td>
                    {/* 基准列：追加评测统一克隆基准 run 的生成数据；已是基准显示徽标，否则给「设为基准」按钮 */}
                    <td className="px-5 py-3 text-center" onClick={(e) => e.stopPropagation()}>
                      {r.isBaseline ? (
                        <span
                          className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700 border border-emerald-200"
                          title="基准运行：追加评测（Judge / 裁判调优）将克隆本次运行的生成结果与人工标注"
                        >
                          <Flag className="h-3 w-3" />基准
                        </span>
                      ) : (
                        <button
                          onClick={() => handleSetBaseline(r)}
                          disabled={settingBaseline !== ''}
                          title="设为基准：追加评测（Judge / 裁判调优）将克隆本次运行的生成结果与人工标注，生成模型不会被重新调用"
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-500 transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-50"
                        >
                          {settingBaseline === r.runId ? <Loader2 className="h-3 w-3 animate-spin" /> : <Flag className="h-3 w-3" />}
                          设为基准
                        </button>
                      )}
                    </td>
                    <td className={`sticky right-0 px-5 py-3 text-right shadow-[-4px_0_12px_rgba(0,0,0,0.05)] z-10 ${isOpen ? stickyBgExpanded : `${stickyBgBase} ${stickyBgHover}`}`}>
                      <div className="inline-flex items-center justify-end gap-1.5 w-full">
                        <Link
                          href={`/runs/${r.runId}`}
                          prefetch
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-700"
                        >
                          查看详情<ExternalLink className="h-3 w-3" />
                        </Link>
                        {/* 删除单条运行结果：只删这一行（run + 明细级联清掉），批次里其他结果不受影响 */}
                        <button
                            onClick={(e) => { e.stopPropagation(); onDeleteRun(r); }}
                            disabled={deleting}
                            className="inline-flex items-center rounded-lg border border-rose-200 bg-white px-2 py-1.5 text-xs font-bold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
                          >
                            <Trash2 className={`h-3 w-3 ${deleting ? 'animate-pulse' : ''}`} />
                          </button>
                      </div>
                    </td>
                  </tr>
                  {isOpen ? (
                    <tr className="border-b border-slate-50 bg-slate-50/40">
                      <td className="px-2 py-4" />
                      <td colSpan={8} className="px-5 py-4">
                        <div className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-400">结果构成（1 / 0 / -1 / / / !；`/` 与 `!` 的原因明细悬浮对应列表列可看）</div>
                        <ResultBreakdown run={r} />
                      </td>
                    </tr>
                  ) : null}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
        </div>
      </div>
      )}
    </section>
  );
}
