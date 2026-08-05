'use client';

import { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowLeft, BarChart3, CheckCircle2, Clock, Database, ExternalLink, RefreshCcw, TerminalSquare, XCircle } from 'lucide-react';

type Run = {
  id: string;
  promptName?: string;
  promptVersionId: string;
  promptDescription?: string | null;
  datasetName?: string;
  datasetDescription?: string | null;
  versionName?: string;
  versionType?: string;
  versionNote?: string | null;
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
  skippedSummary: Record<string, number>;
  accuracy: number | null;
  startedAt: string;
  finishedAt: string | null;
};

type RunItem = {
  id: string;
  caseId: string;
  expectedLabel: string | null;
  predictedLabel: string | null;
  rawModelOutput: string | null;
  matched: boolean | null;
  status: string;
  latencyMs: number | null;
  errorMessage: string | null;
  retryAttempts: number;
  correctAnswer?: string | null;
  note?: string | null;
  sourceTraceUrl?: string | null;
  caseStatus?: string | null;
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

function durationMs(run: Run | null) {
  if (!run?.finishedAt) return null;
  return new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime();
}

export default function RunDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const [runId, setRunId] = useState('');
  const [run, setRun] = useState<Run | null>(null);
  const [items, setItems] = useState<RunItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [labelFilter, setLabelFilter] = useState('');

  useEffect(() => {
    params.then(({ id }) => setRunId(id));
  }, [params]);

  async function loadDetail(id = runId) {
    if (!id) return;
    setLoading(true);
    setMessage('');
    try {
      const response = await fetch(`/api/runs/${id}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '加载运行详情失败');
      setRun(data.run);
      setItems(data.items || []);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '加载运行详情失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadDetail(); }, [runId]);

  const filteredItems = useMemo(() => items.filter((item) => {
    if (statusFilter === 'matched' && item.matched !== true) return false;
    if (statusFilter === 'mismatched' && item.matched !== false) return false;
    if (statusFilter && statusFilter !== 'matched' && statusFilter !== 'mismatched' && item.status !== statusFilter) return false;
    if (labelFilter && item.expectedLabel !== labelFilter && item.predictedLabel !== labelFilter) return false;
    return true;
  }), [items, statusFilter, labelFilter]);

  const ms = durationMs(run);

  return <main className="flex min-h-screen bg-slate-100 text-slate-950"><Sidebar /><section className="min-w-0 flex-1"><header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8"><div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between"><div><a href="/runs" className="mb-3 inline-flex items-center gap-2 text-sm font-bold text-slate-500 hover:text-slate-900"><ArrowLeft className="h-4 w-4" />返回运行历史</a><div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-700"><BarChart3 className="h-4 w-4" />Run Detail</div><h1 className="text-2xl font-bold tracking-tight">运行详情</h1><p className="mt-1 text-sm text-slate-500">查看本次运行的模型、Prompt 版本、Dataset、准确率与每条 case 的对比结果。</p></div><div className="flex flex-wrap gap-2"><button onClick={() => loadDetail()} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white"><RefreshCcw className="h-4 w-4" />刷新</button></div></div></header><div className="px-5 py-5 md:px-8">{message && <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{message}</div>}{loading && <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">加载中...</div>}{run && <><section className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-5"><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">准确率</div><div className="mt-2 text-3xl font-bold">{formatAccuracy(run.accuracy)}</div></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">命中 / 实跑</div><div className="mt-2 text-3xl font-bold">{run.matchedCases}/{run.actualRunCases}</div></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">失败</div><div className="mt-2 text-3xl font-bold">{run.mismatchedCases + run.parseFailedCases + run.apiFailedCases}</div><div className="text-xs text-slate-500">不命中 {run.mismatchedCases} / 解析 {run.parseFailedCases} / API {run.apiFailedCases}</div></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">未参与</div><div className="mt-2 text-3xl font-bold">{run.skippedCases}</div></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">耗时</div><div className="mt-2 text-3xl font-bold">{ms === null ? '-' : `${Math.round(ms / 100) / 10}s`}</div></div></section><section className="mb-5 grid gap-5 xl:grid-cols-[1fr_1fr]"><div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="mb-4 font-bold">运行模型与配置</h2><div className="grid gap-3 text-sm sm:grid-cols-2"><div><div className="text-xs font-bold text-slate-500">Provider</div><Badge tone={run.provider === 'claude' ? 'blue' : 'amber'}>{run.provider}</Badge></div><div><div className="text-xs font-bold text-slate-500">Model</div><div className="mt-1 font-mono font-semibold">{run.model}</div></div><div><div className="text-xs font-bold text-slate-500">范围</div><div className="mt-1 font-semibold">{run.runScope}</div></div><div><div className="text-xs font-bold text-slate-500">并发 / 重试</div><div className="mt-1 font-semibold">{run.concurrency} / {run.retryCount}</div></div><div><div className="text-xs font-bold text-slate-500">开始时间</div><div className="mt-1 font-semibold">{formatDate(run.startedAt)}</div></div><div><div className="text-xs font-bold text-slate-500">结束时间</div><div className="mt-1 font-semibold">{formatDate(run.finishedAt)}</div></div></div></div><div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="mb-4 font-bold">Prompt / Dataset</h2><div className="space-y-3 text-sm"><div><div className="text-xs font-bold text-slate-500">Prompt</div><div className="font-semibold">{run.promptName || '-'}</div>{run.promptDescription && <div className="text-slate-500">{run.promptDescription}</div>}</div><div><div className="text-xs font-bold text-slate-500">Prompt Version</div><div className="font-semibold">{run.versionName || run.promptVersionId} <Badge>{run.versionType || 'version'}</Badge></div>{run.versionNote && <div className="text-slate-500">{run.versionNote}</div>}</div><div><div className="text-xs font-bold text-slate-500">Dataset</div><div className="font-semibold">{run.datasetName || '-'}</div>{run.datasetDescription && <div className="text-slate-500">{run.datasetDescription}</div>}</div></div></div></section><section className="mb-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="mb-4 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between"><div><h2 className="font-bold">Case 明细</h2><p className="text-sm text-slate-500">每条 case 展示 CSV 正确答案、期望标签、模型输出、解析标签和命中情况。</p></div><div className="flex flex-wrap gap-2"><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold"><option value="">全部结果</option><option value="matched">命中</option><option value="mismatched">不命中</option><option value="parse_failed">解析失败</option><option value="failed">API 失败</option></select><select value={labelFilter} onChange={(e) => setLabelFilter(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold"><option value="">全部标签</option><option value="goodcase">goodcase</option><option value="badcase">badcase</option></select></div></div><div className="space-y-3">{filteredItems.map((item) => <article key={item.id} className={`rounded-2xl border p-4 ${item.matched === true ? 'border-emerald-200 bg-emerald-50/30' : 'border-rose-200 bg-rose-50/30'}`}><div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="font-mono text-sm font-bold">{item.caseId}</span>{item.matched === true ? <Badge tone="green"><CheckCircle2 className="mr-1 h-3 w-3" />命中</Badge> : <Badge tone="red"><XCircle className="mr-1 h-3 w-3" />未命中</Badge>}<Badge>{item.status}</Badge>{item.sourceTraceUrl && <a href={item.sourceTraceUrl} target="_blank" className="inline-flex items-center gap-1 text-xs font-bold text-blue-700">Trace<ExternalLink className="h-3 w-3" /></a>}</div><div className="mt-2 grid gap-2 text-sm sm:grid-cols-3"><div><span className="text-xs font-bold text-slate-500">期望标签</span><div className="font-semibold">{item.expectedLabel || '-'}</div></div><div><span className="text-xs font-bold text-slate-500">模型解析</span><div className="font-semibold">{item.predictedLabel || '-'}</div></div><div><span className="text-xs font-bold text-slate-500">耗时 / 重试</span><div className="font-semibold">{item.latencyMs ? `${item.latencyMs}ms` : '-'} / {item.retryAttempts}</div></div></div></div></div>{item.correctAnswer && <div className="mt-3 rounded-xl bg-white p-3 text-sm"><div className="mb-1 text-xs font-bold text-slate-500">CSV 正确答案（description）</div><div className="whitespace-pre-wrap text-slate-700">{item.correctAnswer}</div></div>}{item.note && <div className="mt-3 rounded-xl bg-white p-3 text-sm"><div className="mb-1 text-xs font-bold text-slate-500">备注（ground_truth）</div><div className="whitespace-pre-wrap text-slate-700">{item.note}</div></div>}<div className="mt-3 rounded-xl bg-slate-950 p-3 text-xs text-slate-100"><div className="mb-1 font-bold text-slate-400">模型原始输出</div><pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words">{item.rawModelOutput || item.errorMessage || '-'}</pre></div>{item.errorMessage && <div className="mt-3 rounded-xl bg-rose-100 p-3 text-xs font-semibold text-rose-700">{item.errorMessage}</div>}</article>)}{filteredItems.length === 0 && <div className="p-10 text-center text-sm text-slate-500">没有符合筛选条件的 case 明细。</div>}</div></section><section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="mb-3 font-bold">未参与测试统计</h2><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{Object.entries(run.skippedSummary || {}).map(([key, count]) => <div key={key} className="rounded-xl bg-slate-50 p-3"><div className="text-xs font-bold text-slate-500">{key}</div><div className="text-2xl font-bold">{count}</div></div>)}{Object.keys(run.skippedSummary || {}).length === 0 && <p className="text-sm text-slate-500">本次没有因数据不完整而跳过的 case。</p>}</div></section></>}</div></section></main>;
}
