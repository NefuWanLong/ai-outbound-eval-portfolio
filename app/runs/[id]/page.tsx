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

type ChatMessage = { role?: string; content?: unknown };

type RunItem = {
  id: string;
  caseId: string;
  caseJson?: unknown;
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

function Badge({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'purple' }) {
  const cls = { slate: 'bg-slate-100 text-slate-700', green: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200', red: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200', amber: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200', blue: 'bg-blue-50 text-blue-700 ring-1 ring-blue-200', purple: 'bg-violet-50 text-violet-700 ring-1 ring-violet-200' }[tone];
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

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function messageText(content: unknown) {
  if (typeof content === 'string') return content;
  if (content === null || content === undefined) return '';
  try {
    return JSON.stringify(content, null, 2);
  } catch {
    return String(content);
  }
}

function prettyJson(value: unknown) {
  if (value === null || value === undefined) return '-';
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function getMessages(caseJson: unknown) {
  const record = asRecord(caseJson);
  const input = Array.isArray(record?.input_messages) ? record.input_messages as ChatMessage[] : [];
  const output = Array.isArray(record?.output_messages) ? record.output_messages as ChatMessage[] : [];
  return { input, output };
}

function roleMeta(message: ChatMessage, section: 'input' | 'output') {
  const role = String(message.role || 'user').toLowerCase();
  const content = messageText(message.content);
  if (section === 'output') return { label: role === 'assistant' ? '标准答案 / 老师输出' : `标准答案 / ${role}`, tone: 'green' as const };
  if (role === 'assistant') return { label: '老师输出', tone: 'blue' as const };
  if (content.includes('[Student Speak]')) return { label: '学生发言', tone: 'amber' as const };
  if (content.includes('[Commit Reason] 学生沉默')) return { label: '学生沉默', tone: 'amber' as const };
  return { label: role === 'user' ? '输入上下文 / 学生侧' : role, tone: 'slate' as const };
}

function snippet(value: string | null | undefined, max = 120) {
  if (!value) return '-';
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length > max ? `${normalized.slice(0, max)}...` : normalized;
}

function CaseConversation({ item }: { item: RunItem }) {
  const { input, output } = getMessages(item.caseJson);
  const caseRecord = asRecord(item.caseJson);
  return <div className="space-y-5">
    <section className="rounded-2xl border border-slate-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div><h3 className="font-bold">Case 基础信息</h3><p className="text-xs text-slate-500">case_id、CSV 正确答案、标签和模型输出结果。</p></div>
        {item.sourceTraceUrl && <a href={item.sourceTraceUrl} target="_blank" className="inline-flex items-center gap-1 rounded-lg bg-blue-50 px-3 py-2 text-xs font-bold text-blue-700">打开 Trace <ExternalLink className="h-3 w-3" /></a>}
      </div>
      <div className="grid gap-3 text-sm md:grid-cols-4">
        <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs font-bold text-slate-500">case_id</div><div className="mt-1 font-mono font-bold">{item.caseId}</div></div>
        <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs font-bold text-slate-500">期望标签</div><div className="mt-1 font-bold">{item.expectedLabel || '-'}</div></div>
        <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs font-bold text-slate-500">模型预测</div><div className="mt-1 font-bold">{item.predictedLabel || '-'}</div></div>
        <div className="rounded-xl bg-slate-50 p-3"><div className="text-xs font-bold text-slate-500">结果</div><div className="mt-1">{item.matched === true ? <Badge tone="green">命中</Badge> : <Badge tone="red">未命中</Badge>}</div></div>
      </div>
      {item.correctAnswer && <div className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm"><div className="mb-1 text-xs font-bold text-emerald-700">CSV 正确答案（description）</div><div className="whitespace-pre-wrap text-slate-800">{item.correctAnswer}</div></div>}
      {item.note && <div className="mt-3 rounded-xl bg-slate-50 p-3 text-sm"><div className="mb-1 text-xs font-bold text-slate-500">备注（ground_truth）</div><div className="whitespace-pre-wrap text-slate-700">{item.note}</div></div>}
    </section>

    <section className="rounded-2xl border border-slate-200 bg-white p-4">
      <h3 className="mb-3 font-bold">老师 / 学生对话格式化</h3>
      <div className="space-y-3">
        {input.length === 0 && <div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">这个 case 没有可识别的 input_messages。</div>}
        {input.map((message, index) => {
          const meta = roleMeta(message, 'input');
          return <article key={`input-${index}`} className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="mb-2 flex flex-wrap items-center gap-2"><Badge tone={meta.tone}>{meta.label}</Badge><span className="font-mono text-xs font-bold text-slate-400">#{index + 1}</span></div>
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words text-sm leading-6 text-slate-800">{messageText(message.content)}</pre>
          </article>;
        })}
      </div>
    </section>

    <section className="rounded-2xl border border-slate-200 bg-white p-4">
      <h3 className="mb-3 font-bold">Case 内参考输出（output_messages）</h3>
      <div className="space-y-3">
        {output.length === 0 && <div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-500">这个 case 没有 output_messages。</div>}
        {output.map((message, index) => {
          const meta = roleMeta(message, 'output');
          return <article key={`output-${index}`} className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4">
            <div className="mb-2 flex flex-wrap items-center gap-2"><Badge tone={meta.tone}>{meta.label}</Badge><span className="font-mono text-xs font-bold text-slate-400">#{index + 1}</span></div>
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words text-sm leading-6 text-slate-800">{messageText(message.content)}</pre>
          </article>;
        })}
      </div>
    </section>

    <section className="rounded-2xl border border-slate-200 bg-white p-4">
      <h3 className="mb-3 font-bold">模型输出与 CSV 正确答案</h3>
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 text-sm shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="text-xs font-bold uppercase tracking-wide text-blue-700">模型原始输出</div>
            <Badge tone="blue">Model Output</Badge>
          </div>
          <div className="max-h-80 overflow-auto rounded-lg border border-blue-100 bg-white p-3 leading-6 text-slate-800">
            <pre className="whitespace-pre-wrap break-words font-sans">{item.rawModelOutput || item.errorMessage || '-'}</pre>
          </div>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 text-sm shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="text-xs font-bold uppercase tracking-wide text-emerald-700">CSV 正确答案（description）</div>
            <Badge tone="green">Answer</Badge>
          </div>
          <div className="max-h-80 overflow-auto rounded-lg border border-emerald-100 bg-white p-3 leading-6 text-slate-800">
            <pre className="whitespace-pre-wrap break-words font-sans">{item.correctAnswer || '-'}</pre>
          </div>
        </div>
      </div>
      <details className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs" open={false}><summary className="cursor-pointer font-bold text-slate-700">查看完整 case JSON</summary><pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-words text-slate-700">{prettyJson(caseRecord || item.caseJson)}</pre></details>
    </section>
  </div>;
}

export default function RunDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const [runId, setRunId] = useState('');
  const [run, setRun] = useState<Run | null>(null);
  const [items, setItems] = useState<RunItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [labelFilter, setLabelFilter] = useState('');
  const [selectedItem, setSelectedItem] = useState<RunItem | null>(null);

  useEffect(() => { params.then(({ id }) => setRunId(id)); }, [params]);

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

  return <main className="flex min-h-screen bg-slate-100 text-slate-950"><Sidebar /><section className="min-w-0 flex-1"><header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8"><div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between"><div><a href="/runs" className="mb-3 inline-flex items-center gap-2 text-sm font-bold text-slate-500 hover:text-slate-900"><ArrowLeft className="h-4 w-4" />返回运行历史</a><div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-700"><BarChart3 className="h-4 w-4" />Run Detail</div><h1 className="text-2xl font-bold tracking-tight">运行详情</h1><p className="mt-1 text-sm text-slate-500">列表展示关键 case 结果；点击任意 case 查看老师/学生对话格式化详情。</p></div><div className="flex flex-wrap gap-2"><button onClick={() => loadDetail()} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white"><RefreshCcw className="h-4 w-4" />刷新</button></div></div></header><div className="px-5 py-5 md:px-8">{message && <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">{message}</div>}{loading && <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">加载中...</div>}{run && <><section className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-5"><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">准确率</div><div className="mt-2 text-3xl font-bold">{formatAccuracy(run.accuracy)}</div></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">命中 / 实跑</div><div className="mt-2 text-3xl font-bold">{run.matchedCases}/{run.actualRunCases}</div></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">失败</div><div className="mt-2 text-3xl font-bold">{run.mismatchedCases + run.parseFailedCases + run.apiFailedCases}</div><div className="text-xs text-slate-500">不命中 {run.mismatchedCases} / 解析 {run.parseFailedCases} / API {run.apiFailedCases}</div></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">未参与</div><div className="mt-2 text-3xl font-bold">{run.skippedCases}</div></div><div className="rounded-2xl border border-slate-200 bg-white p-4"><div className="text-xs font-bold text-slate-500">耗时</div><div className="mt-2 text-3xl font-bold">{ms === null ? '-' : `${Math.round(ms / 100) / 10}s`}</div></div></section><section className="mb-5 grid gap-5 xl:grid-cols-[1fr_1fr]"><div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="mb-4 font-bold">运行模型与配置</h2><div className="grid gap-3 text-sm sm:grid-cols-2"><div><div className="text-xs font-bold text-slate-500">Provider</div><Badge tone={run.provider === 'claude' ? 'blue' : 'amber'}>{run.provider}</Badge></div><div><div className="text-xs font-bold text-slate-500">Model</div><div className="mt-1 font-mono font-semibold">{run.model}</div></div><div><div className="text-xs font-bold text-slate-500">范围</div><div className="mt-1 font-semibold">{run.runScope}</div></div><div><div className="text-xs font-bold text-slate-500">并发 / 重试</div><div className="mt-1 font-semibold">{run.concurrency} / {run.retryCount}</div></div><div><div className="text-xs font-bold text-slate-500">开始时间</div><div className="mt-1 font-semibold">{formatDate(run.startedAt)}</div></div><div><div className="text-xs font-bold text-slate-500">结束时间</div><div className="mt-1 font-semibold">{formatDate(run.finishedAt)}</div></div></div></div><div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="mb-4 font-bold">Prompt / Dataset</h2><div className="space-y-3 text-sm"><div><div className="text-xs font-bold text-slate-500">Prompt</div><div className="font-semibold">{run.promptName || '-'}</div>{run.promptDescription && <div className="text-slate-500">{run.promptDescription}</div>}</div><div><div className="text-xs font-bold text-slate-500">Prompt Version</div><div className="font-semibold">{run.versionName || run.promptVersionId} <Badge>{run.versionType || 'version'}</Badge></div>{run.versionNote && <div className="text-slate-500">{run.versionNote}</div>}</div><div><div className="text-xs font-bold text-slate-500">Dataset</div><div className="font-semibold">{run.datasetName || '-'}</div>{run.datasetDescription && <div className="text-slate-500">{run.datasetDescription}</div>}</div></div></div></section><section className="mb-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="mb-4 flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between"><div><h2 className="font-bold">Case 结果列表</h2><p className="text-sm text-slate-500">列表只展示关键结果信息，点击一行查看完整 case 对话、参考输出和原始 JSON。</p></div><div className="flex flex-wrap gap-2"><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold"><option value="">全部结果</option><option value="matched">命中</option><option value="mismatched">不命中</option><option value="parse_failed">解析失败</option><option value="failed">API 失败</option></select><select value={labelFilter} onChange={(e) => setLabelFilter(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold"><option value="">全部标签</option><option value="goodcase">goodcase</option><option value="badcase">badcase</option></select></div></div><div className="overflow-hidden rounded-xl border border-slate-200"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-3 py-3">case_id</th><th className="px-3 py-3">结果</th><th className="px-3 py-3">期望 / 预测</th><th className="px-3 py-3">正确答案摘要</th><th className="px-3 py-3">模型输出摘要</th><th className="px-3 py-3">耗时</th><th className="px-3 py-3">操作</th></tr></thead><tbody>{filteredItems.map((item) => <tr key={item.id} className="cursor-pointer border-t border-slate-200 hover:bg-slate-50" onClick={() => setSelectedItem(item)}><td className="px-3 py-3 font-mono font-bold">{item.caseId}</td><td className="px-3 py-3">{item.matched === true ? <Badge tone="green"><CheckCircle2 className="mr-1 h-3 w-3" />命中</Badge> : <Badge tone="red"><XCircle className="mr-1 h-3 w-3" />未命中</Badge>}<div className="mt-1 text-xs text-slate-500">{item.status}</div></td><td className="px-3 py-3"><div><span className="text-xs text-slate-400">expected</span> <b>{item.expectedLabel || '-'}</b></div><div><span className="text-xs text-slate-400">predicted</span> <b>{item.predictedLabel || '-'}</b></div></td><td className="max-w-sm px-3 py-3 text-slate-600">{snippet(item.correctAnswer, 160)}</td><td className="max-w-sm px-3 py-3 text-slate-600">{snippet(item.rawModelOutput || item.errorMessage, 160)}</td><td className="px-3 py-3 whitespace-nowrap">{item.latencyMs ? `${item.latencyMs}ms` : '-'}<div className="text-xs text-slate-500">重试 {item.retryAttempts}</div></td><td className="px-3 py-3"><button onClick={(event) => { event.stopPropagation(); setSelectedItem(item); }} className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-bold text-white">查看详情</button></td></tr>)}</tbody></table>{filteredItems.length === 0 && <div className="p-10 text-center text-sm text-slate-500">没有符合筛选条件的 case 明细。</div>}</div></section><section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="mb-3 font-bold">未参与测试统计</h2><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{Object.entries(run.skippedSummary || {}).map(([key, count]) => <div key={key} className="rounded-xl bg-slate-50 p-3"><div className="text-xs font-bold text-slate-500">{key}</div><div className="text-2xl font-bold">{count}</div></div>)}{Object.keys(run.skippedSummary || {}).length === 0 && <p className="text-sm text-slate-500">本次没有因数据不完整而跳过的 case。</p>}</div></section></>}</div></section>{selectedItem && <div className="fixed inset-0 z-50 flex bg-slate-950/50 p-4" onClick={() => setSelectedItem(null)}><div className="ml-auto h-full w-full max-w-5xl overflow-hidden rounded-2xl bg-slate-100 shadow-2xl" onClick={(event) => event.stopPropagation()}><div className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4"><div><div className="text-xs font-bold uppercase tracking-wide text-blue-700">Case Detail</div><h2 className="text-xl font-black">{selectedItem.caseId}</h2></div><button onClick={() => setSelectedItem(null)} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold">关闭</button></div><div className="h-[calc(100%-73px)] overflow-auto p-5"><CaseConversation item={selectedItem} /></div></div></div>}</main>;
}
