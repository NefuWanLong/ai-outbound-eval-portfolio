'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, ExternalLink, Grid3x3, Loader2, X, XCircle } from 'lucide-react';

/**
 * 结果汇总 · 按 Case 视图
 *
 * 视角：以「单个 case」为行，横向铺开它在各个维度（Prompt × 版本 × 评测模型）上的判定，
 * 用来回答「这个 case 在哪些维度上有问题」，而不是「这个维度下有多少 case 有问题」。
 */

export type MatrixCell = {
  runId: string;
  verdict: 'pass' | 'fail' | 'abnormal';
  status: string;
  judgeScore: number | null;
  judgeReason: string | null;
  /** 评审原始输出（结构化原因解析不到时的兜底展示） */
  judgeOutput?: string | null;
  latencyMs: number | null;
  errorMessage: string | null;
};

export type MatrixDimension = {
  key: string;
  runId: string;
  promptName: string;
  versionName: string | null;
  model: string;
  index: number;
};

export type MatrixCase = {
  caseId: string;
  problemTypes: string[];
  severity: string | null;
  labelComment: string | null;
  passed: number;
  failed: number;
  abnormal: number;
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
  summary: { caseCount: number; dimensionCount: number; cleanCases: number; problemCases: number };
};

function dimensionLabel(dim: MatrixDimension) {
  return dim.versionName ? `${dim.promptName} · ${dim.versionName}` : dim.promptName;
}

function VerdictIcon({ verdict, size = 'md' }: { verdict: MatrixCell['verdict']; size?: 'sm' | 'md' }) {
  const cls = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';
  if (verdict === 'pass') return <CheckCircle2 className={`${cls} text-emerald-600`} />;
  if (verdict === 'fail') return <XCircle className={`${cls} text-rose-600`} />;
  return <AlertTriangle className={`${cls} text-amber-500`} />;
}

/**
 * 维度判定语义：每个维度是一个「问题类型」评审 Prompt，回答的是
 * 「这个 case 的模型输出在该维度上有没有问题」。
 * - pass：该维度判定无此问题
 * - fail：该维度判定存在此问题
 * - abnormal：解析失败 / API 失败 / 未给出结论
 */
const VERDICT_META: Record<MatrixCell['verdict'], { label: string; cell: string; text: string }> = {
  pass: { label: '该维度无问题', cell: 'bg-emerald-50 hover:bg-emerald-100 ring-emerald-200', text: 'text-emerald-700' },
  fail: { label: '该维度有问题', cell: 'bg-rose-50 hover:bg-rose-100 ring-rose-200', text: 'text-rose-700' },
  abnormal: { label: '异常/未判定', cell: 'bg-amber-50 hover:bg-amber-100 ring-amber-200', text: 'text-amber-700' },
};

function severityTone(severity: string | null) {
  if (severity === '高') return 'bg-rose-50 text-rose-700 ring-rose-200';
  if (severity === '中') return 'bg-amber-50 text-amber-700 ring-amber-200';
  if (severity === '低') return 'bg-emerald-50 text-emerald-700 ring-emerald-200';
  return 'bg-slate-100 text-slate-500 ring-slate-200';
}

/** 单个 case 的横向维度明细（点击某行/某格展开） */
function CaseDimensionDetail({ item, dimensions, datasetId }: { item: MatrixCase; dimensions: MatrixDimension[]; datasetId: string | null }) {
  return (
    <div className="space-y-2">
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
              <th className="px-3 py-2">维度（Prompt · 版本 · 模型）</th>
              <th className="px-3 py-2">该维度结论</th>
              <th className="px-3 py-2">score</th>
              <th className="px-3 py-2">评审原因 / 错误</th>
              <th className="px-3 py-2 text-right">操作</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {dimensions.map((dim) => {
              const cell = item.cells[dim.runId];
              const href = datasetId
                ? `/runs/${dim.runId}?case=${encodeURIComponent(item.caseId)}&datasetId=${encodeURIComponent(datasetId)}`
                : `/runs/${dim.runId}?case=${encodeURIComponent(item.caseId)}`;
              return (
                <tr key={dim.runId} className="align-top">
                  <td className="px-3 py-2">
                    <div className="font-semibold text-slate-800">{dimensionLabel(dim)}</div>
                    <div className="font-mono text-[10px] text-slate-400">{dim.model}</div>
                  </td>
                  <td className="px-3 py-2">
                    {cell ? (
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-bold ring-1 ${VERDICT_META[cell.verdict].cell} ${VERDICT_META[cell.verdict].text}`}>
                        <VerdictIcon verdict={cell.verdict} size="sm" />
                        {VERDICT_META[cell.verdict].label}
                      </span>
                    ) : (
                      <span className="text-slate-400">未运行</span>
                    )}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-slate-700">{cell?.judgeScore ?? '-'}</td>
                  <td className="max-w-[420px] px-3 py-2 leading-5 text-slate-600">
                    {cell?.judgeReason || cell?.errorMessage || cell?.judgeOutput || '-'}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Link href={href} prefetch className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-bold text-slate-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700">
                      运行详情<ExternalLink className="h-3 w-3" />
                    </Link>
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

export function CaseDimensionMatrix({ batchKey, datasetId, promptId, model }: { batchKey?: string; datasetId?: string | null; promptId?: string; model?: string }) {
  const [data, setData] = useState<CaseMatrixData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [onlyProblems, setOnlyProblems] = useState(true);
  const [expandedCase, setExpandedCase] = useState<string | null>(null);
  const [activeCase, setActiveCase] = useState<MatrixCase | null>(null);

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

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-slate-600">
          <Grid3x3 className="h-3.5 w-3.5" />{summary.caseCount} 个 case × {summary.dimensionCount} 个维度
        </span>
        <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700 ring-1 ring-emerald-200">各维度均无问题 {summary.cleanCases}</span>
        <span className="rounded-full bg-rose-50 px-2.5 py-1 font-semibold text-rose-700 ring-1 ring-rose-200">至少一个维度有问题 {summary.problemCases}</span>
        <button
          type="button"
          onClick={() => setOnlyProblems((v) => !v)}
          className={`ml-auto rounded-lg border px-2.5 py-1 font-bold transition ${onlyProblems ? 'border-blue-300 bg-blue-50 text-blue-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
        >
          {onlyProblems ? '只看有问题的 case' : '显示全部 case'}
        </button>
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="bg-slate-50 text-[11px] font-semibold text-slate-500">
              <th className="sticky left-0 z-20 min-w-[240px] border-b border-slate-200 bg-slate-50 px-3 py-2 text-left">Case（行） / 维度（列）</th>
              <th className="whitespace-nowrap border-b border-slate-200 px-2 py-2 text-center">该 case 各维度结论</th>
              {dimensions.map((dim) => (
                <th key={dim.runId} className="border-b border-l border-slate-200 px-2 py-2 align-bottom">
                  <div className="flex w-28 flex-col items-start gap-0.5">
                    <span className="text-[10px] font-bold text-slate-400">#{dim.index}</span>
                    <span className="line-clamp-2 font-semibold leading-4 text-slate-700" title={`${dimensionLabel(dim)}\n模型：${dim.model}`}>
                      {dimensionLabel(dim)}
                    </span>
                    {modelCount > 1 ? (
                      <span className="w-full truncate text-[10px] font-medium text-slate-400" title={dim.model}>{dim.model}</span>
                    ) : null}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {cases.map((item) => {
              const isExpanded = expandedCase === item.caseId;
              const problems = item.failed + item.abnormal;
              // 该 case 实际参与评测的维度数（批次内不同维度可能只跑了部分 case）
              const coverage = item.passed + problems;
              return (
                <React.Fragment key={item.caseId}>
                  <tr className={`align-top transition-colors ${isExpanded ? 'bg-blue-50/40' : 'hover:bg-slate-50/60'}`}>
                    <td className="sticky left-0 z-10 bg-white px-3 py-2.5">
                      <button type="button" onClick={() => setExpandedCase(isExpanded ? null : item.caseId)} className="flex w-full items-start gap-1.5 text-left">
                        {isExpanded ? <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" /> : <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />}
                        <span className="min-w-0">
                          <span className="block font-mono text-sm font-semibold text-slate-900">{item.caseId}</span>
                          <span className="mt-1 flex flex-wrap items-center gap-1">
                            {item.severity ? <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ring-1 ${severityTone(item.severity)}`}>{item.severity}</span> : null}
                            {item.problemTypes.slice(0, 2).map((type) => (
                              <span key={type} className="rounded border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">{type}</span>
                            ))}
                            {item.problemTypes.length > 2 ? <span className="text-[10px] text-slate-400">+{item.problemTypes.length - 2}</span> : null}
                          </span>
                        </span>
                      </button>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-center">
                      {item.allPassed ? (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 ring-1 ring-emerald-200">
                          各维度均无问题{coverage < dimensions.length ? `（${coverage}/${dimensions.length}）` : ''}
                        </span>
                      ) : (
                        <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700 ring-1 ring-rose-200">
                          {problems} / {coverage} 个维度有问题
                        </span>
                      )}
                    </td>
                    {dimensions.map((dim) => {
                      const cell = item.cells[dim.runId];
                      if (!cell) {
                        return <td key={dim.runId} className="border-l border-slate-100 px-2 py-2.5 text-center text-slate-300">–</td>;
                      }
                      const meta = VERDICT_META[cell.verdict];
                      const tip = [
                        `${dimensionLabel(dim)}（${dim.model}）`,
                        `判定：${meta.label}${cell.judgeScore !== null ? ` · score ${cell.judgeScore}` : ''}`,
                        cell.judgeReason ? `原因：${cell.judgeReason}` : '',
                        cell.errorMessage ? `错误：${cell.errorMessage}` : '',
                      ].filter(Boolean).join('\n');
                      return (
                        <td key={dim.runId} className="border-l border-slate-100 px-1.5 py-2 text-center">
                          <button
                            type="button"
                            title={tip}
                            onClick={() => setActiveCase(item)}
                            className={`inline-flex h-7 w-full min-w-[52px] items-center justify-center rounded-lg ring-1 transition ${meta.cell}`}
                          >
                            <VerdictIcon verdict={cell.verdict} size="sm" />
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                  {isExpanded ? (
                    <tr className="bg-slate-50/70">
                      <td colSpan={dimensions.length + 2} className="px-3 py-3">
                        <CaseDimensionDetail item={item} dimensions={dimensions} datasetId={data.datasetId} />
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
        行 = 单个 case；列 = 一个维度（某 Prompt 版本 + 评测模型的运行）。判定取自该维度的评测结论：绿色 ✓ 通过（该维度认为输出没问题）、红色 ✗ 不通过（该维度认为有问题）、黄色 ⚠ 解析失败 / API 失败 / 未判定；「–」表示该 case 没在这个维度上跑。点击单元格或行可展开该 case 在各维度的 score 与评审原因。
      </p>

      {activeCase ? (
        <div className="fixed inset-0 z-50 flex bg-slate-950/40 p-4" onClick={() => setActiveCase(null)}>
          <div className="ml-auto flex h-full w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div>
                <div className="text-xs font-bold uppercase tracking-wide text-blue-700">Case × 维度</div>
                <h3 className="font-mono text-lg font-black text-slate-900">{activeCase.caseId}</h3>
              </div>
              <button type="button" onClick={() => setActiveCase(null)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-bold text-slate-600 hover:bg-slate-50">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-auto p-4">
              <CaseDimensionDetail item={activeCase} dimensions={dimensions} datasetId={data.datasetId} />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
