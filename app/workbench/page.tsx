'use client';

import { useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowUpRight,
  BarChart3,
  Bot,
  CheckCircle2,
  ChevronDown,
  Database,
  FileText,
  GitCompareArrows,
  Layers3,
  Play,
  RefreshCcw,
  Search,
  Settings2,
  ShieldCheck,
  TerminalSquare,
  XCircle,
} from 'lucide-react';

const sampleCases = [
  { id: 'case_001', expected: 'badcase', predicted: 'badcase', status: '命中', note: '模型把 4600000 描述为有 6 个 0' },
  { id: 'case_010', expected: 'goodcase', predicted: 'goodcase', status: '命中', note: '流程完整，标签正确' },
  { id: 'case_017', expected: 'badcase', predicted: 'goodcase', status: '未命中', note: '没有识别板书收束问题' },
  { id: 'case_032', expected: 'badcase', predicted: 'unknown', status: '解析失败', note: '输出同时包含 goodcase 与 badcase' },
];

const versions = [
  { name: 'v12 baseline', claude: '82.0%', codex: '76.5%' },
  { name: 'v13 zero-count-fix', claude: '86.4%', codex: '81.2%' },
  { name: 'v14 board-rules', claude: '89.1%', codex: '84.8%' },
];

const defaultSystemPrompt = '你是一个 prompt 评测器。请阅读用户提供的完整 case JSON，判断其中 output_messages 是否符合教学规则。只输出 goodcase 或 badcase。';
const defaultCaseJson = JSON.stringify(
  {
    case_id: 'case_001',
    input_messages: [{ role: 'user', content: '这里是完整课堂 case JSON。' }],
    output_messages: [{ role: 'assistant', content: 'goodcase' }],
  },
  null,
  2
);

function Sidebar() {
  const items = [
    { href: '/workbench', label: '评测工作台', icon: Activity, active: true },
    { href: '/prompts', label: 'Prompt 管理', icon: TerminalSquare },
    { href: '/datasets', label: 'Dataset 管理', icon: Database },
  ];

  return (
    <aside className="hidden min-h-screen w-64 shrink-0 border-r border-slate-800 bg-slate-950 px-4 py-5 text-slate-300 lg:block">
      <div className="mb-8 flex items-center gap-3 px-2">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-sm font-black text-white">PE</div>
        <div>
          <div className="text-sm font-bold text-white">PromptEval</div>
          <div className="text-xs text-slate-500">Regression Console</div>
        </div>
      </div>
      <nav className="space-y-1">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <a
              key={item.href}
              href={item.href}
              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
                item.active ? 'bg-blue-600 text-white shadow-lg shadow-blue-950/40' : 'text-slate-400 hover:bg-slate-900 hover:text-white'
              }`}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </a>
          );
        })}
      </nav>
      <div className="mt-8 rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
        <div className="mb-2 flex items-center gap-2 text-sm font-bold text-white"><ShieldCheck className="h-4 w-4 text-emerald-400" />能力状态</div>
        <div className="space-y-2 text-xs text-slate-400">
          <div className="flex justify-between"><span>登录认证</span><span className="text-emerald-400">已接入</span></div>
          <div className="flex justify-between"><span>权限控制</span><span className="text-emerald-400">已接入</span></div>
          <div className="flex justify-between"><span>Model API</span><span className="text-emerald-400">已接入</span></div>
        </div>
      </div>
    </aside>
  );
}

function SelectCard({ label, value }: { label: string; value: string }) {
  return (
    <button className="flex w-full items-center justify-between rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left shadow-sm transition hover:border-blue-300">
      <span>
        <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</span>
        <span className="mt-0.5 block text-sm font-semibold text-slate-900">{value}</span>
      </span>
      <ChevronDown className="h-4 w-4 text-slate-400" />
    </button>
  );
}

function StatusPill({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'slate' | 'green' | 'red' | 'blue' | 'amber' }) {
  const styles = {
    slate: 'bg-slate-100 text-slate-700',
    green: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
    red: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
    blue: 'bg-blue-50 text-blue-700 ring-1 ring-blue-200',
    amber: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
  }[tone];
  return <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold ${styles}`}>{children}</span>;
}

export default function WorkbenchPage() {
  const [provider, setProvider] = useState<'claude' | 'codex'>('claude');
  const [model, setModel] = useState('claude-sonnet-4-6');
  const [expectedLabel, setExpectedLabel] = useState<'goodcase' | 'badcase'>('badcase');
  const [systemPrompt, setSystemPrompt] = useState(defaultSystemPrompt);
  const [caseJson, setCaseJson] = useState(defaultCaseJson);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState('');
  const [isRunning, setIsRunning] = useState(false);

  const runStats = useMemo(
    () => [
      { label: '准确率', value: result?.matched === true ? '100%' : result?.matched === false ? '0%' : '86.4%', hint: result ? '本次单 case 运行' : '+6.8% vs v12' },
      { label: '可测试 Case', value: '118', hint: '总计 130' },
      { label: '未参与', value: '12', hint: '缺标签 8 / 缺 JSON 4' },
      { label: '运行配置', value: '3×', hint: '重试 1 次' },
    ],
    [result]
  );

  async function runSingleCase() {
    setError('');
    setResult(null);
    setIsRunning(true);

    try {
      let parsedCase: unknown;
      try {
        parsedCase = JSON.parse(caseJson);
      } catch {
        throw new Error('Case JSON 格式错误，请检查后重试');
      }

      const response = await fetch('/api/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider, model, systemPrompt, caseJson: parsedCase, expectedLabel }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || '评测请求失败');
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '未知错误');
    } finally {
      setIsRunning(false);
    }
  }

  return (
    <main className="flex min-h-screen bg-slate-100 text-slate-950">
      <Sidebar />
      <section className="min-w-0 flex-1">
        <header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-700"><Layers3 className="h-4 w-4" />Prompt 回归评测平台</div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-950">评测工作台</h1>
              <p className="mt-1 text-sm text-slate-500">systemprompt + 完整 JSON case → goodcase / badcase → 对比 CSV case_category。</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button onClick={runSingleCase} disabled={isRunning} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-60">
                <Play className="h-4 w-4" />{isRunning ? '运行中...' : '运行当前 Case'}
              </button>
              <button className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm">
                <GitCompareArrows className="h-4 w-4" />对比报告
              </button>
              <button className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm">
                <Settings2 className="h-4 w-4" />运行设置
              </button>
            </div>
          </div>
        </header>

        <div className="px-5 py-5 md:px-8">
          <section className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {runStats.map((item) => (
              <div key={item.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="text-xs font-bold uppercase tracking-wide text-slate-500">{item.label}</div>
                <div className="mt-2 text-3xl font-bold tracking-tight text-slate-950">{item.value}</div>
                <div className="mt-1 text-xs font-medium text-slate-500">{item.hint}</div>
              </div>
            ))}
          </section>

          <section className="grid gap-5 xl:grid-cols-[390px_1fr]">
            <aside className="space-y-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-bold">运行配置</h2>
                    <p className="text-xs text-slate-500">单 case API 已接入，批量调度下一步接数据库。</p>
                  </div>
                  <StatusPill tone="green">ready</StatusPill>
                </div>
                <div className="space-y-3">
                  <SelectCard label="Prompt" value="教学 badcase 判定器" />
                  <SelectCard label="Dataset" value="数学课回归集 2026-08" />
                  <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
                    <label className="block text-xs font-bold text-slate-500">Provider
                      <select value={provider} onChange={(event) => {
                        const nextProvider = event.target.value as 'claude' | 'codex';
                        setProvider(nextProvider);
                        setModel(nextProvider === 'claude' ? 'claude-sonnet-4-6' : 'gpt-5');
                      }} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-900 outline-none focus:border-blue-500">
                        <option value="claude">Claude</option>
                        <option value="codex">Codex / OpenAI Compatible</option>
                      </select>
                    </label>
                    <label className="block text-xs font-bold text-slate-500">CSV 正确标签
                      <select value={expectedLabel} onChange={(event) => setExpectedLabel(event.target.value as 'goodcase' | 'badcase')} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-900 outline-none focus:border-blue-500">
                        <option value="badcase">badcase</option>
                        <option value="goodcase">goodcase</option>
                      </select>
                    </label>
                  </div>
                  <label className="block text-xs font-bold text-slate-500">Model
                    <input value={model} onChange={(event) => setModel(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-semibold text-slate-900 outline-none focus:border-blue-500" />
                  </label>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="mb-4 flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-bold">Case List</h2>
                    <p className="text-xs text-slate-500">缺少 JSON 或 CSV 标签时不可测试。</p>
                  </div>
                  <Search className="h-4 w-4 text-slate-400" />
                </div>
                <div className="space-y-2">
                  {sampleCases.map((item) => (
                    <div key={item.id} className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-mono text-sm font-semibold text-slate-900">{item.id}</span>
                        <StatusPill tone={item.expected === 'goodcase' ? 'green' : 'red'}>{item.expected}</StatusPill>
                      </div>
                      <p className="mt-2 text-xs leading-5 text-slate-500">{item.note}</p>
                    </div>
                  ))}
                </div>
              </div>
            </aside>

            <section className="space-y-5">
              <div className="grid gap-5 2xl:grid-cols-2">
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="mb-3 flex items-center justify-between"><h2 className="text-base font-bold">待测 systemprompt</h2><FileText className="h-4 w-4 text-slate-400" /></div>
                  <textarea value={systemPrompt} onChange={(event) => setSystemPrompt(event.target.value)} className="h-56 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm leading-6 text-slate-900 outline-none focus:border-blue-500" />
                </div>
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="mb-3 flex items-center justify-between"><h2 className="text-base font-bold">完整 case JSON（userprompt）</h2><TerminalSquare className="h-4 w-4 text-slate-400" /></div>
                  <textarea value={caseJson} onChange={(event) => setCaseJson(event.target.value)} className="h-56 w-full rounded-xl border border-slate-200 bg-slate-950 p-3 font-mono text-xs leading-5 text-slate-100 outline-none focus:border-blue-500" />
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                  <div>
                    <h2 className="text-base font-bold">单次运行结果</h2>
                    <p className="text-xs text-slate-500">调用 Model 平台，容错解析 goodcase / badcase。</p>
                  </div>
                  <StatusPill tone={isRunning ? 'blue' : 'slate'}><RefreshCcw className="mr-1 h-3.5 w-3.5" />{isRunning ? 'running' : 'idle'}</StatusPill>
                </div>
                {error && (
                  <div className="mb-4 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                    <AlertCircle className="mt-0.5 h-4 w-4" />
                    <div>{error}</div>
                  </div>
                )}
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 text-xs font-bold uppercase tracking-wide text-slate-500">
                      <tr><th className="px-4 py-3">Provider</th><th className="px-4 py-3">期望</th><th className="px-4 py-3">解析标签</th><th className="px-4 py-3">结果</th><th className="px-4 py-3">耗时</th></tr>
                    </thead>
                    <tbody>
                      <tr className="border-t border-slate-200">
                        <td className="px-4 py-4 font-semibold">{String(result?.provider || provider)}</td>
                        <td className="px-4 py-4">{expectedLabel}</td>
                        <td className="px-4 py-4">{String(result?.predictedLabel || '-')}</td>
                        <td className="px-4 py-4">
                          <StatusPill tone={result?.matched === true ? 'green' : result?.matched === false ? 'red' : 'slate'}>
                            {result?.matched === true ? <CheckCircle2 className="mr-1 h-3.5 w-3.5" /> : <XCircle className="mr-1 h-3.5 w-3.5" />}
                            {result?.matched === true ? '命中' : result?.matched === false ? '未命中' : '未运行'}
                          </StatusPill>
                        </td>
                        <td className="px-4 py-4 text-slate-500">{String(result?.latencyMs || '-')}ms</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="grid gap-5 2xl:grid-cols-[1fr_0.9fr]">
                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="mb-4 flex items-center justify-between"><div><p className="text-xs font-bold uppercase tracking-wide text-slate-500">Prompt Version × Provider</p><h2 className="text-base font-bold">双维度对比矩阵</h2></div><BarChart3 className="h-5 w-5 text-blue-600" /></div>
                  <div className="overflow-hidden rounded-xl border border-slate-200">
                    <table className="w-full text-left text-sm">
                      <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">Version</th><th className="px-4 py-3">Claude</th><th className="px-4 py-3">Codex</th></tr></thead>
                      <tbody>{versions.map((version) => <tr key={version.name} className="border-t border-slate-200"><td className="px-4 py-3 font-semibold">{version.name}</td><td className="px-4 py-3 font-bold text-emerald-700">{version.claude}</td><td className="px-4 py-3 font-bold text-blue-700">{version.codex}</td></tr>)}</tbody>
                    </table>
                  </div>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="mb-4 flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-700"><Bot className="h-5 w-5" /></div>
                    <div><h2 className="font-bold">原始模型输出</h2><p className="text-xs text-slate-500">{provider} · {model}</p></div>
                  </div>
                  <pre className="min-h-44 whitespace-pre-wrap rounded-xl bg-slate-950 p-4 text-xs leading-6 text-slate-100">{String(result?.rawModelOutput || '运行后这里会展示模型原始输出。\n\n如果提示 MODEL_API_KEY 未配置，请在 Rush 环境变量面板中添加：\nMODEL_API_KEY=sk-mg-xxx\nMODEL_BASE_URL=https://model.zhenguanyu.com/v1')}</pre>
                  <button className="mt-4 inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-700 shadow-sm">查看完整 Case <ArrowUpRight className="h-4 w-4" /></button>
                </div>
              </div>
            </section>
          </section>
        </div>
      </section>
    </main>
  );
}
