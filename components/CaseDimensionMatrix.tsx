'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronRight, ExternalLink, Grid3x3, Loader2, X } from 'lucide-react';
import { RunConfigChips, RunItemDetailView, VerdictIcon, type RunItemDetailData, type RunSummary } from '@/components/RunItemDetail';
import { RUN_FAILED_REASON_META, UNSCORABLE_REASON_META, VERDICT_CODES, VERDICT_META, type RunFailedReason, type UnscorableReason, type VerdictCode } from '@/lib/verdict';

/**
 * 结果汇总 · 按 Case 视图
 *
 * 视角：以「单个 case」为行，横向铺开它在各个维度（Prompt × 版本 × 评测模型）上的判定，
 * 用来回答「这个 case 在哪些维度上不通过」，而不是「这个维度下有多少 case 不通过」。
 */

export type MatrixCell = {
  runId: string;
  /** 五态判定码：1 通过 / 0 不通过 / -1 无法判断 / / 无法评测 / ! 运行失败 */
  verdict: VerdictCode;
  /** 判定为 `/` 时的原因：judge 评审判定无法评测 / no_eval_target 无可评对象 */
  unscorableReason?: UnscorableReason | null;
  /** 判定为 `!` 时的原因：generator_api_failed / judge_api_failed 调用失败 / judge_empty_output 评审无输出 / parse_failed 解析失败 */
  runFailedReason?: RunFailedReason | null;
  status: string;
  judgeScore: number | null;
  judgeReason: string | null;
  /** 评审原始输出（结构化原因解析不到时的兜底展示） */
  judgeOutput?: string | null;
  latencyMs: number | null;
  errorMessage: string | null;
  /** 人工核验判定码（如有） */
  manualVerdictCode?: VerdictCode | null;
};

export type MatrixDimension = {
  key: string;
  runId: string;
  promptName: string;
  versionName: string | null;
  model: string;
  index: number;
  /** 该维度覆盖的 case 数 */
  coverage: number;
  passed: number;
  failed: number;
  /** 无法判断（-1） */
  undecided: number;
  /** 无法评测（/）：评审判定无法评测 / 无可评对象 */
  unscorable: number;
  /** 运行失败（!）：调用失败 / 评审无输出 / 解析失败 */
  runFailed: number;
};

export type MatrixCase = {
  caseId: string;
  problemTypes: string[];
  severity: string | null;
  labelComment: string | null;
  passed: number;
  failed: number;
  undecided: number;
  unscorable: number;
  runFailed: number;
  allPassed: boolean;
  cells: Record<string, MatrixCell>;
};

export type CaseMatrixData = {
  batchKey: string | null;
  datasetId: string | null;
  datasetName: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  dimensions: MatrixDimension[];
  cases: MatrixCase[];
  summary: {
    caseCount: number;
    dimensionCount: number;
    cleanCases: number;
    problemCases: number;
    failedCases: number;
    /** 「不通过」里包含无法判断 / 无法评测 / 运行失败的 case 数 */
    abnormalCases: number;
    totalCells: number;
    passCells: number;
    failCells: number;
    undecidedCells: number;
    unscorableCells: number;
    runFailedCells: number;
    casePassRate: number | null;
    cellPassRate: number | null;
  };
};

function dimensionLabel(dim: MatrixDimension, includeModel = false) {
  const base = dim.versionName ? `${dim.promptName} · ${dim.versionName}` : dim.promptName;
  return includeModel ? `${dim.model} ${base}` : base;
}

/** 是否为多模型对比（同一批维度里出现 ≥2 个评测模型）：
 *  多模型时维度标签必须带上模型名，否则「同一 Prompt × 不同模型」的组合无法区分。 */
function hasMultipleModels(dimensions: MatrixDimension[]) {
  return new Set(dimensions.map((dim) => dim.model)).size > 1;
}

/** 判定码在矩阵里的图标（尺寸更大，颜色取自共享元数据） */
function CellIcon({ code, size = 'md' }: { code: VerdictCode; size?: 'sm' | 'md' }) {
  const cls = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';
  return <span className={VERDICT_META[code].text}><VerdictIcon code={code} className={cls} /></span>;
}

function severityTone(severity: string | null) {
  if (severity === '高') return 'bg-rose-50 text-rose-700 ring-rose-200';
  if (severity === '中') return 'bg-amber-50 text-amber-700 ring-amber-200';
  if (severity === '低') return 'bg-emerald-50 text-emerald-700 ring-emerald-200';
  return 'bg-slate-100 text-slate-500 ring-slate-200';
}

function formatPercent(value: number | null) {
  if (value === null || Number.isNaN(value)) return '-';
  return `${(value * 100).toFixed(1)}%`;
}

/** 数据汇总：总量 / 通过 / 未通过 / 通过率（case 级 + 判定格级）+ 各维度通过率 */
function MatrixSummary({ summary, dimensions }: { summary: CaseMatrixData['summary']; dimensions: MatrixDimension[] }) {
  const [showDimensions, setShowDimensions] = useState(false);
  const passRate = summary.casePassRate;
  // 多模型对比时维度标签需要带模型名，否则同 Prompt × 不同模型无法区分
  const multiModel = hasMultipleModels(dimensions);
  // 通过率条：不通过的部分按「纯不通过 / 含异常」分色
  const cleanPct = summary.caseCount > 0 ? (summary.cleanCases / summary.caseCount) * 100 : 0;
  const failedPct = summary.caseCount > 0 ? (summary.failedCases / summary.caseCount) * 100 : 0;
  const abnormalPct = summary.caseCount > 0 ? (summary.abnormalCases / summary.caseCount) * 100 : 0;

  const metrics = [
    { label: 'Case 总数', value: summary.caseCount, tone: 'text-slate-900', unit: '个' },
    { label: '通过（全维度 1）', value: summary.cleanCases, tone: 'text-emerald-700', unit: '个' },
    { label: '未通过', value: summary.problemCases, tone: 'text-rose-700', unit: '个' },
    { label: 'Case 通过率', value: formatPercent(passRate), tone: 'text-blue-700', unit: '' },
  ];
  // 判定不通过中含 -1 无法判断 / 无法评测 / 运行失败 的 case 数：悬浮说明用
  const withAbnormalHint =
    summary.abnormalCases > 0 ? `其中 ${summary.abnormalCases} 个含 -1 无法判断 / / 无法评测 / ! 运行失败` : '';

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-xs font-bold text-slate-700">数据汇总</span>
        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
          <Grid3x3 className="h-3 w-3" />
          {summary.caseCount} 个 case × {summary.dimensionCount} 个维度
        </span>
        <span className="text-[11px] text-slate-400">
          汇总口径：按单条 case 的最终结论（「是否通过」列）统计
        </span>
        <button
          type="button"
          onClick={() => setShowDimensions((v) => !v)}
          className="ml-auto inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[11px] font-bold text-slate-500 hover:bg-slate-50 hover:text-blue-700"
        >
          {showDimensions ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          {showDimensions ? '收起各维度通过率' : '展开各维度通过率'}
        </button>
      </div>

      {/* 核心数字 */}
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {metrics.map((metric) => (
          <div key={metric.label} className="rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2">
            <div className="text-[11px] font-semibold text-slate-500">{metric.label}</div>
            <div className={`mt-0.5 text-xl font-black tabular-nums ${metric.tone}`}>
              {metric.value}
              {metric.unit ? <span className="ml-0.5 text-xs font-bold text-slate-400">{metric.unit}</span> : null}
            </div>
          </div>
        ))}
      </div>

      {/* case 级通过率条：绿=通过，红=纯不通过，琥珀=含异常 */}
      <div className="mt-2">
        <div className="flex h-2 w-full overflow-hidden rounded-full bg-slate-100">
          <div className="h-full bg-emerald-500" style={{ width: `${cleanPct}%` }} title={`通过 ${summary.cleanCases} 个`} />
          <div className="h-full bg-rose-500" style={{ width: `${failedPct}%` }} title={`不通过（纯 0） ${summary.failedCases} 个`} />
          <div className="h-full bg-amber-400" style={{ width: `${abnormalPct}%` }} title={`不通过（含 -1 / / / !） ${summary.abnormalCases} 个`} />
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" />通过 {summary.cleanCases}</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-rose-500" />不通过（纯 0） {summary.failedCases}</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-400" />不通过（含 -1 / / / !） {summary.abnormalCases}</span>
          {withAbnormalHint ? <span className="text-amber-600">{withAbnormalHint}</span> : null}
        </div>
      </div>

      {/* 各维度通过率 */}
      {showDimensions ? (
        <div className="mt-3 overflow-hidden rounded-lg border border-slate-200">
          <table className="w-full text-left text-[11px]">
            <thead className="bg-slate-50 font-semibold text-slate-500">
              <tr>
                <th className="px-2 py-1.5">维度</th>
                <th className="px-2 py-1.5 text-center">覆盖 case</th>
                <th className="px-2 py-1.5 text-center">1 · 通过</th>
                <th className="px-2 py-1.5 text-center">0 · 不通过</th>
                <th className="px-2 py-1.5 text-center">-1 · 无法判断</th>
                <th className="px-2 py-1.5 text-center">/ · 无法评测</th>
                <th className="px-2 py-1.5 text-center">! · 运行失败</th>
                <th className="w-40 px-2 py-1.5">通过率</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {dimensions.map((dim) => {
                // 通过率只看有效判定格（1 / 0）：-1 无法判断、/ 无法评测、! 运行失败不拉低通过率
                const decisive = dim.passed + dim.failed;
                const rate = decisive > 0 ? dim.passed / decisive : null;
                const pct = rate === null ? 0 : rate * 100;
                return (
                  <tr key={dim.runId} className="text-slate-600">
                    <td className="px-2 py-1.5">
                      <div className="flex min-w-0 items-center gap-1">
                        <span className="shrink-0 rounded bg-slate-100 px-1 font-bold text-slate-500">#{dim.index}</span>
                        <span className="truncate" title={`${dimensionLabel(dim, multiModel)}\n模型：${dim.model}`}>{dimensionLabel(dim, multiModel)}</span>
                      </div>
                    </td>
                    <td className="px-2 py-1.5 text-center tabular-nums">{dim.coverage}</td>
                    <td className="px-2 py-1.5 text-center tabular-nums text-emerald-700">{dim.passed}</td>
                    <td className="px-2 py-1.5 text-center tabular-nums text-rose-700">{dim.failed}</td>
                    <td className="px-2 py-1.5 text-center tabular-nums text-amber-600">{dim.undecided}</td>
                    <td className="px-2 py-1.5 text-center tabular-nums text-slate-500">{dim.unscorable}</td>
                    <td className="px-2 py-1.5 text-center tabular-nums text-violet-600">{dim.runFailed}</td>
                    <td className="px-2 py-1.5">
                      <div className="flex items-center gap-1.5">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                          <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="w-10 shrink-0 text-right font-bold tabular-nums">{formatPercent(rate)}</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

/** 单个 case 的横向维度明细（点击某行/某格展开） */
function CaseDimensionDetail({ item, dimensions, datasetId, onOpenRun }: { item: MatrixCase; dimensions: MatrixDimension[]; datasetId: string | null; onOpenRun: (runId: string, caseId: string) => void }) {
  // 多模型对比时主标签带上模型名（#模型 Prompt · 版本），次行仍保留完整模型 ID
  const multiModel = hasMultipleModels(dimensions);
  return (
    <div className="space-y-2">
      {item.problemTypes.length > 0 || item.severity ? (
        <div className="flex flex-wrap items-center gap-1 text-[11px]">
          <span className="font-bold text-slate-500">标注问题类型：</span>
          {item.severity ? <span className={`rounded px-1.5 py-0.5 font-bold ring-1 ${severityTone(item.severity)}`}>{item.severity}</span> : null}
          {item.problemTypes.map((type) => (
            <span key={type} className="rounded border border-violet-200 bg-violet-50 px-1.5 py-0.5 font-semibold text-violet-700">{type}</span>
          ))}
        </div>
      ) : null}
      {item.labelComment ? (
        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-700">
          <span className="mr-1 font-bold text-slate-500">标注问题描述：</span>
          <span className="whitespace-pre-wrap">{item.labelComment}</span>
        </div>
      ) : null}
      <div className="overflow-hidden rounded-xl border border-slate-200">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2">维度（#N · Prompt · 版本 · 模型）</th>
              <th className="px-3 py-2">该维度结论</th>
              <th className="px-3 py-2">score</th>
              <th className="px-3 py-2">评审原因 / 错误</th>
              <th className="px-3 py-2 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {dimensions.map((dim) => {
              const cell = item.cells[dim.runId];
              return (
                <tr key={dim.runId} className="align-top">
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1">
                      <span className="rounded bg-slate-100 px-1 text-[10px] font-bold text-slate-500">#{dim.index}</span>
                      <span className="font-semibold text-slate-800">{dimensionLabel(dim, multiModel)}</span>
                    </div>
                    <div className="font-mono text-[10px] text-slate-400">{dim.model}</div>
                  </td>
                  <td className="px-3 py-2">
                    {cell ? (
                      <div className="flex flex-col gap-1">
                        <span title={VERDICT_META[cell.verdict].hint} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 font-bold ring-1 ${VERDICT_META[cell.verdict].cell} ${VERDICT_META[cell.verdict].text}`}>
                          <CellIcon code={cell.verdict} size="sm" />
                          {cell.verdict} · {VERDICT_META[cell.verdict].label}
                        </span>
                        {cell.manualVerdictCode && (
                          <div className="text-[10px] font-bold">
                            {cell.manualVerdictCode === cell.verdict ? (
                              <span className="text-emerald-600">人工核验：一致</span>
                            ) : (
                              <span className="text-rose-600">人工纠偏为：{cell.manualVerdictCode}</span>
                            )}
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="text-slate-400">未运行</span>
                    )}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-slate-700">{cell?.judgeScore ?? '-'}</td>
                  <td className="max-w-[420px] px-3 py-2 leading-5 text-slate-600">
                    {cell?.judgeReason || cell?.errorMessage || cell?.judgeOutput || '-'}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      onClick={() => onOpenRun(dim.runId, item.caseId)}
                      title="在右侧直接查看该维度下这个 case 的完整运行详情（对话、两步评测输入输出、重测），不用跳页等待"
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-bold text-slate-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                    >
                      运行详情<ExternalLink className="h-3 w-3" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** 抽屉内嵌的运行详情：按需拉取单个 case 的完整明细（比整页跳转加载整个 run 快得多） */
function EmbeddedRunDetail({ runId, caseId, onBack, onOverwritten }: { runId: string; caseId: string; onBack: () => void; onOverwritten?: () => void }) {
  const [run, setRun] = useState<RunSummary | null>(null);
  const [item, setItem] = useState<RunItemDetailData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setItem(null);
    setRun(null);
    fetch(`/api/runs/${runId}/case/${encodeURIComponent(caseId)}`)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '加载运行详情失败');
        if (!active) return;
        setRun(json.run);
        setItem(json.item);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : '加载运行详情失败');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [runId, caseId]);

  return <div className="flex h-full flex-col overflow-hidden">
    <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3.5">
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-xs font-bold text-slate-600 hover:bg-slate-50"
        >
          <ArrowLeft className="h-3.5 w-3.5" />返回维度结论
        </button>
        <div className="min-w-0">
          <div className="text-xs font-bold uppercase tracking-wide text-blue-700">运行详情 · {run?.datasetName || ''}</div>
          <h3 className="truncate font-mono text-base font-black text-slate-900">{caseId}</h3>
        </div>
      </div>
    </div>
    {run ? (
      <div className="border-b border-slate-200 bg-white px-5 py-2">
        <RunConfigChips run={run} />
      </div>
    ) : null}
    <div className="flex-1 overflow-auto bg-slate-100 p-4">
      {loading ? (
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-6 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />正在加载该 case 的运行详情…
        </div>
      ) : error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</div>
      ) : run && item ? (
        <RunItemDetailView item={item} run={run} runId={runId} onOverwrite={onOverwritten} />
      ) : null}
    </div>
  </div>;
}

export function CaseDimensionMatrix({ batchKey, datasetId, promptId, model, onlyProblemsDefault = false }: { batchKey?: string; datasetId?: string | null; promptId?: string; model?: string; onlyProblemsDefault?: boolean }) {
  const [data, setData] = useState<CaseMatrixData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** 默认展示全部 case（含通过的）；需要聚焦问题时再手动切「只看不通过的 case」 */
  const [onlyProblems, setOnlyProblems] = useState(onlyProblemsDefault);
  /** 维度全名图例默认展开：列头只有 #N，需要图例才能对上维度 */
  const [showLegend, setShowLegend] = useState(true);
  const [expandedCase, setExpandedCase] = useState<string | null>(null);
  const [activeCase, setActiveCase] = useState<MatrixCase | null>(null);
  /** 抽屉内嵌运行详情：点「运行详情」后不跳页，直接在本抽屉切换视图 */
  const [embeddedRun, setEmbeddedRun] = useState<{ runId: string; caseId: string } | null>(null);

  const load = useCallback((silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    const qs = new URLSearchParams();
    if (batchKey) qs.set('batchKey', batchKey);
    if (datasetId) qs.set('datasetId', datasetId);
    if (promptId) qs.set('promptId', promptId);
    if (model) qs.set('model', model);
    return fetch(qs.toString() ? `/api/analytics/case-matrix?${qs.toString()}` : '/api/analytics/case-matrix')
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '加载失败');
        setData(json);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : '加载失败');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [batchKey, datasetId, promptId, model]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const qs = new URLSearchParams();
    if (batchKey) qs.set('batchKey', batchKey);
    if (datasetId) qs.set('datasetId', datasetId);
    if (promptId) qs.set('promptId', promptId);
    if (model) qs.set('model', model);
    fetch(qs.toString() ? `/api/analytics/case-matrix?${qs.toString()}` : '/api/analytics/case-matrix')
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || '加载失败');
        if (active) setData(json);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : '加载失败');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [batchKey, datasetId, promptId, model]);

  const dimensions = data?.dimensions || [];
  const cases = useMemo(() => {
    const list = data?.cases || [];
    return onlyProblems ? list.filter((item) => !item.allPassed) : list;
  }, [data, onlyProblems]);

  if (loading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-6 text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" />正在加载 case × 维度矩阵…
      </div>
    );
  }

  if (error) {
    return <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{error}</div>;
  }

  if (!data || dimensions.length === 0 || data.cases.length === 0) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white px-4 py-6 text-sm text-slate-400">
        该批次没有可用于按 Case 展示的评测明细。
      </div>
    );
  }

  const { summary } = data;
  // 仅当批次里含多个评测模型时，才在列头额外显示模型名（单模型时维度名已足够）
  const modelCount = new Set(dimensions.map((dim) => dim.model)).size;
  // 多模型对比：维度标签变成「模型 Prompt · 版本」，同 Prompt × 不同模型一眼可分
  const multiModel = modelCount > 1;

  return (
    <div className="space-y-3">
      <MatrixSummary summary={summary} dimensions={dimensions} />

      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-[11px] text-slate-400">
          当前展示 {cases.length} / {summary.caseCount} 个 case
        </span>
        <button
          type="button"
          onClick={() => setOnlyProblems((v) => !v)}
          className={`ml-auto rounded-lg border px-2.5 py-1 font-bold transition ${onlyProblems ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
        >
          {onlyProblems ? `显示全部 case（${summary.caseCount}）` : '只看不通过的 case'}
        </button>
      </div>

      {/* 维度图例：表头只留 #N 保持紧凑，全名在这里一一对应 */}
      <div className="rounded-xl bg-slate-50 px-3 py-2">
        <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-semibold text-slate-500">
          <span>维度图例</span>
          <button
            type="button"
            onClick={() => setShowLegend((v) => !v)}
            className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 font-bold text-slate-500 hover:bg-white hover:text-blue-700"
          >
            {showLegend ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
            {showLegend ? '收起' : `展开（${dimensions.length}）`}
          </button>
          <span className="ml-auto flex items-center gap-2 font-medium text-slate-400">
            {VERDICT_CODES.map((code) => (
              <span key={code} className="inline-flex items-center gap-0.5"><CellIcon code={code} size="sm" />{code} · {VERDICT_META[code].label}</span>
            ))}
            <span>– 未运行</span>
          </span>
        </div>
        {showLegend ? (
          <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] leading-4 text-slate-600 sm:grid-cols-3 xl:grid-cols-4">
            {dimensions.map((dim) => (
              <span key={dim.runId} className="flex min-w-0 items-center gap-1">
                <span className="shrink-0 rounded bg-white px-1 font-bold text-slate-400 ring-1 ring-slate-200">#{dim.index}</span>
                <span className="truncate" title={`${dimensionLabel(dim, multiModel)}\n模型：${dim.model}`}>{dimensionLabel(dim, multiModel)}</span>
              </span>
            ))}
          </div>
        ) : null}
      </div>

      <div className="thin-scrollbar overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="bg-slate-50 text-[11px] font-semibold text-slate-500">
              <th className="sticky left-0 z-20 w-full min-w-[200px] border-b border-slate-200 bg-slate-50 px-3 py-2 text-left">Case / 维度</th>
              {dimensions.map((dim) => (
                <th key={dim.runId} className="w-9 min-w-[30px] border-b border-l border-slate-200 px-0.5 py-2 text-center align-bottom">
                  <span className="text-[10px] font-bold text-slate-400" title={`${dimensionLabel(dim, multiModel)}\n模型：${dim.model}`}>
                    #{dim.index}
                  </span>
                </th>
              ))}
              <th className="w-24 whitespace-nowrap border-b border-l border-slate-200 px-1.5 py-2 text-center">是否通过</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {cases.map((item) => {
              const isExpanded = expandedCase === item.caseId;
              const problems = item.failed + item.undecided + item.unscorable + item.runFailed;
              // 该 case 实际参与评测的维度数（批次内不同维度可能只跑了部分 case）
              const coverage = item.passed + problems;
              // 非 1 的维度（0 / -1 / / / !），用于悬浮提示
              const problemDims = dimensions.filter((dim) => {
                const cell = item.cells[dim.runId];
                return cell && cell.verdict !== '1';
              });
              // 非 1 / 非 0 的维度明细（-1 / / / !），用于悬浮提示与「未判定」标签
              const abnormalBreakdown = `-1 无法判断 ${item.undecided} / / 无法评测 ${item.unscorable} / ! 运行失败 ${item.runFailed}`;
              return (
                <React.Fragment key={item.caseId}>
                  <tr className={`align-top transition-colors ${isExpanded ? 'bg-blue-50/40' : 'hover:bg-slate-50/60'}`}>
                    <td className="sticky left-0 z-10 bg-white px-3 py-2">
                      <button type="button" onClick={() => setExpandedCase(isExpanded ? null : item.caseId)} className="flex w-full items-center gap-1.5 text-left">
                        {isExpanded ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
                        <span className="min-w-0 truncate font-mono text-sm font-semibold text-slate-900">{item.caseId}</span>
                        {item.severity ? <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold ring-1 ${severityTone(item.severity)}`}>{item.severity}</span> : null}
                        {item.problemTypes.slice(0, 1).map((type) => (
                          <span key={type} className="shrink-0 rounded border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">{type}</span>
                        ))}
                        {item.problemTypes.length > 1 ? <span className="shrink-0 text-[10px] text-slate-400">+{item.problemTypes.length - 1}</span> : null}
                      </button>
                    </td>
                    {dimensions.map((dim) => {
                      const cell = item.cells[dim.runId];
                      if (!cell) {
                        return <td key={dim.runId} className="border-l border-slate-100 px-0.5 py-1.5 text-center text-[11px] text-slate-300">–</td>;
                      }
                      const meta = VERDICT_META[cell.verdict];
                      const tip = [
                        `${dimensionLabel(dim, multiModel)}（${dim.model}）`,
                        `判定：${cell.verdict} · ${meta.label}${cell.judgeScore !== null ? ` · score ${cell.judgeScore}` : ''}`,
                        cell.manualVerdictCode ? `人工核验：${cell.manualVerdictCode === cell.verdict ? '一致' : `纠偏为 ${cell.manualVerdictCode} · ${VERDICT_META[cell.manualVerdictCode].label}`}` : '',
                        cell.verdict === '/' && cell.unscorableReason ? `原因：${UNSCORABLE_REASON_META[cell.unscorableReason].label}` : '',
                        cell.verdict === '!' && cell.runFailedReason ? `原因：${RUN_FAILED_REASON_META[cell.runFailedReason].label}` : '',
                        cell.judgeReason ? `原因：${cell.judgeReason}` : '',
                        cell.errorMessage ? `错误：${cell.errorMessage}` : '',
                      ].filter(Boolean).join('\n');
                      return (
                        <td key={dim.runId} className="border-l border-slate-100 px-0.5 py-1.5 text-center">
                          <button
                            type="button"
                            title={tip}
                            onClick={() => setActiveCase(item)}
                            className={`inline-flex h-6 w-6 items-center justify-center rounded-md ring-1 transition ${meta.cell}`}
                          >
                            <CellIcon code={cell.verdict} size="sm" />
                          </button>
                        </td>
                      );
                    })}
                    {/* 总体结论：全维度 1 = 通过；任一维度 0 = 不通过；只有 -1 / / / ! = 未判定 */}
                    <td className="border-l border-slate-100 px-1.5 py-2 text-center align-middle">
                      {item.allPassed ? (
                        <span
                          title={`该 case 跑的 ${coverage} 个维度全部判为 1（通过）`}
                          className="inline-block whitespace-nowrap rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200"
                        >
                          1 · 通过
                        </span>
                      ) : item.failed > 0 ? (
                        <span
                          title={`${problems} / ${coverage} 个维度非 1${item.undecided + item.unscorable + item.runFailed > 0 ? `（其中 ${abnormalBreakdown}）` : ''}${problemDims.length ? `\n${problemDims.map((dim) => `#${dim.index} ${dimensionLabel(dim, multiModel)} = ${item.cells[dim.runId].verdict}`).join('\n')}` : ''}`}
                          className="inline-block whitespace-nowrap rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700 ring-1 ring-rose-200"
                        >
                          0 · 不通过
                        </span>
                      ) : (
                        <span
                          title={`该 case 的 ${coverage} 个维度都未给出有效判定（${abnormalBreakdown}）${problemDims.length ? `\n${problemDims.map((dim) => `#${dim.index} ${dimensionLabel(dim, multiModel)} = ${item.cells[dim.runId].verdict}`).join('\n')}` : ''}`}
                          className={`inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ${item.runFailed > 0 && item.undecided === 0 && item.unscorable === 0 ? 'bg-violet-50 text-violet-700 ring-violet-200' : 'bg-amber-50 text-amber-700 ring-amber-200'}`}
                        >
                          {item.unscorable > 0 && item.undecided === 0 && item.runFailed === 0 ? '/ · 无法评测' : item.runFailed > 0 && item.undecided === 0 && item.unscorable === 0 ? '! · 运行失败' : '-1 · 无法判断'}
                        </span>
                      )}
                    </td>
                  </tr>
                  {isExpanded ? (
                    <tr className="bg-slate-50/70">
                      <td colSpan={dimensions.length + 2} className="px-3 py-3">
                        <CaseDimensionDetail item={item} dimensions={dimensions} datasetId={data.datasetId} onOpenRun={(runId, caseId) => { setActiveCase(item); setEmbeddedRun({ runId, caseId }); }} />
                      </td>
                    </tr>
                  ) : null}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
        {cases.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-slate-400">该批次所有 case 在各维度上均通过。</div>
        ) : null}
      </div>

      <p className="text-[11px] leading-4 text-slate-400">
        行 = 单个 case；列 #N = 一个维度（见上方图例）。判定码：<b>1</b> 通过 / <b>0</b> 不通过 / <b>-1</b> 无法判断（信息不足）/ <b>/</b> 无法评测（评审按标准判定不可评测 / 无可评对象）/ <b>!</b> 运行失败（模型调用失败 / 评审无输出 / 解析失败），-1、/ 与 ! 不计入通过率。点击行展开该 case 在各维度的判定与评审原因，点击单元格查看该维度详情。最后一列给出总体结论：全部维度为 1 =「通过」，任一维度为 0 =「不通过」，其余情况按 -1 无法判断 / / 无法评测 / ! 运行失败 展示。
      </p>

      {activeCase ? (
        <div className="fixed inset-0 z-50 flex bg-slate-950/40 p-4" onClick={() => { setActiveCase(null); setEmbeddedRun(null); }}>
          <div className="ml-auto flex h-full w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl" onClick={(event) => event.stopPropagation()}>
            {embeddedRun ? (
              // 「运行详情」内嵌视图：点返回回到本 case 的维度结论列表；覆盖结果后刷新矩阵再返回
              <EmbeddedRunDetail
                runId={embeddedRun.runId}
                caseId={embeddedRun.caseId}
                onBack={() => setEmbeddedRun(null)}
                onOverwritten={() => { load(true).then(() => setEmbeddedRun(null)); }}
              />
            ) : (
              <>
                <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
                  <div>
                    <div className="text-xs font-bold uppercase tracking-wide text-blue-700">Case × 维度</div>
                    <h3 className="font-mono text-lg font-black text-slate-900">{activeCase.caseId}</h3>
                  </div>
                  <button type="button" onClick={() => { setActiveCase(null); setEmbeddedRun(null); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-bold text-slate-600 hover:bg-slate-50">
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex-1 overflow-auto p-4">
                  <CaseDimensionDetail item={activeCase} dimensions={dimensions} datasetId={data.datasetId} onOpenRun={(runId, caseId) => setEmbeddedRun({ runId, caseId })} />
                </div>
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
