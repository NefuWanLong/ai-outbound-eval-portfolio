'use client';

import { useEffect, useMemo, useState } from 'react';
import { Activity, BarChart3, Clock, Database, ExternalLink, RefreshCcw, TerminalSquare } from 'lucide-react';

type Run = {
  id: string;
  promptName?: string;
  promptVersionId: string;
  datasetName?: string;
  versionName?: string;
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

function Sidebar() {
  return <aside className="hidden min-h-screen w-64 shrink-0 border-r border-slate-800 bg-slate-950 px-4 py-5 text-slate-300 lg:block"><div className="mb-8 flex items-center gap-3 px-2"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-sm font-black text-white">PE</div><div><div className="text-sm font-bold text-white">PromptEval</div><div className="text-xs text-slate-500">Regression Console</div></div></div><nav className="space-y-1"><a href="/workbench" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-400 hover:bg-slate-900 hover:text-white"><Activity className="h-4 w-4" />评测工作台</a><a href="/prompts" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-400 hover:bg-slate-900 hover:text-white"><TerminalSquare className="h-4 w-4" />Prompt 管理</a><a href="/datasets" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-400 hover:bg-slate-900 hover:text-white"><Database className="h-4 w-4" />Dataset 管理</a><a href="/runs" className="flex items-center gap-3 rounded-xl bg-blue-600 px-3 py-2.5 text-sm font-semibold text-white"><BarChart3 className="h-4 w-4" />运行结果</a></nav></aside>;
}

function Badge({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' }) {
  const cls = { slate: 'bg-slate-100 text-slate-700', green: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200', red: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200', amber: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200', blue: 'bg-blue-50 text-blue-700 ring-1 ring-blue-200' }[tone];
  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${cls}`}>{children}</span>;
}

function formatAccuracy(value: number | null) {
  if (value === null || Number.isNaN(value)) return '-';
  return `${Math.round(value * 1000) / 10}%`;
}

function formatDate(value: string | null) {
  if (!value) return '-';
  return new Date(value).toLocaleString('zh-CN');
}

export default function RunsPage() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [providerFilter, setProviderFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [datasetScopeName, setDatasetScopeName] = useState('');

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

  const filteredRuns = useMemo(() => runs.filter((run) => {
    if (providerFilter && run.provider !== providerFilter) return false;
    if (statusFilter && run.status !== statusFilter) return false;
    return true;
  }), [runs, providerFilter, statusFilter]);

  const latest = runs[0];

  return <main className="flex min-h-screen bg-slate-100 text-slate-950"><Sidebar /><section className="min-w-0 flex-1"><header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8"><div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between"><div><div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-700"><BarChart3 className="h-4 w-4" />Run Results</div><h1 className="text-2xl font-bold tracking-tight">运行结果</h1><p className="mt-1 text-sm text-slate-500">{datasetScopeName ? `当前只展示 Dataset「${datasetScopeName}」的历史评测。` : '查看历史评测、运行模型、Prompt 版本、Dataset 和 case 级命中明细。'}</p></div><div className="flex flex-wrap gap-2"><a href="/workbench" className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">回到工作台</a>{datasetScopeName && <a href="/runs" className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">查看全部运行</a>}<button onClick={loadRuns} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white"><RefreshCcw className="h-4 w-4" />刷新</button></div></div></header><div className="px-5 py-5 md:px-8">{message && <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{message}</div>}<section className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">总运行数</div><div className="mt-2 text-3xl font-bold">{runs.length}</div></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">最近准确率</div><div className="mt-2 text-3xl font-bold">{formatAccuracy(latest?.accuracy ?? null)}</div></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">最近模型</div><div className="mt-2 truncate text-lg font-bold">{latest ? `${latest.provider} / ${latest.model}` : '-'}</div></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">最近 Dataset</div><div className="mt-2 truncate text-lg font-bold">{latest?.datasetName || '-'}</div></div></section><section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="mb-4 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between"><div><h2 className="font-bold">运行历史</h2><p className="text-sm text-slate-500">点击“查看详情”进入单次运行报告。</p></div><div className="flex flex-wrap gap-2"><select value={providerFilter} onChange={(e) => setProviderFilter(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold"><option value="">全部 Provider</option><option value="claude">Claude</option><option value="codex">Codex</option></select><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold"><option value="">全部状态</option><option value="completed">completed</option><option value="failed">failed</option><option value="running">running</option><option value="cancelled">cancelled</option></select></div></div><div className="overflow-hidden rounded-xl border border-slate-200"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-3">运行时间</th><th className="px-3 py-3">Prompt / Version</th><th className="px-3 py-3">Dataset</th><th className="px-3 py-3">模型</th><th className="px-3 py-3">范围</th><th className="px-3 py-3">准确率</th><th className="px-3 py-3">命中</th><th className="px-3 py-3">异常</th><th className="px-3 py-3">操作</th></tr></thead><tbody>{filteredRuns.map((run) => <tr key={run.id} className="border-t border-slate-200 hover:bg-slate-50"><td className="px-3 py-3"><div className="flex items-center gap-2"><Clock className="h-4 w-4 text-slate-400" /><span>{formatDate(run.startedAt)}</span></div></td><td className="px-3 py-3"><div className="font-semibold">{run.promptName || '-'}</div><div className="text-xs text-slate-500">{run.versionName || run.promptVersionId}</div></td><td className="px-3 py-3 font-semibold">{run.datasetName || '-'}</td><td className="px-3 py-3"><Badge tone={run.provider === 'claude' ? 'blue' : 'amber'}>{run.provider}</Badge><div className="mt-1 max-w-44 truncate font-mono text-xs text-slate-500">{run.model}</div></td><td className="px-3 py-3"><Badge>{run.runScope}</Badge><div className="mt-1 text-xs text-slate-500">并发 {run.concurrency} / 重试 {run.retryCount}</div></td><td className="px-3 py-3 text-lg font-bold">{formatAccuracy(run.accuracy)}</td><td className="px-3 py-3">{run.matchedCases} / {run.actualRunCases}</td><td className="px-3 py-3 text-xs text-slate-500">解析 {run.parseFailedCases}<br />API {run.apiFailedCases}<br />未参与 {run.skippedCases}</td><td className="px-3 py-3"><a href={`/runs/${run.id}`} className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white">查看详情<ExternalLink className="h-3 w-3" /></a></td></tr>)}</tbody></table>{!loading && filteredRuns.length === 0 && <div className="p-10 text-center text-sm text-slate-500">暂无运行结果。请先在工作台执行一次评测。</div>}{loading && <div className="p-10 text-center text-sm text-slate-500">加载中...</div>}</div></section></div></section></main>;
}
