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
  GitCompareArrows,
  Play,
  RefreshCcw,
  Search,
  ShieldCheck,
  Sparkles,
  TerminalSquare,
  WandSparkles,
  XCircle,
} from 'lucide-react';

const sampleCases = [
  {
    id: 'case_001',
    expected: 'badcase',
    predicted: 'badcase',
    status: '命中',
    note: '模型把 4600000 描述为有 6 个 0',
  },
  {
    id: 'case_010',
    expected: 'goodcase',
    predicted: 'goodcase',
    status: '命中',
    note: '流程完整，标签正确',
  },
  {
    id: 'case_017',
    expected: 'badcase',
    predicted: 'goodcase',
    status: '未命中',
    note: '没有识别板书收束问题',
  },
  {
    id: 'case_032',
    expected: 'badcase',
    predicted: 'unknown',
    status: '解析失败',
    note: '输出同时包含 goodcase 与 badcase',
  },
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

function TopNav() {
  const items = [
    { href: '/workbench', label: '工作台', icon: Activity, active: true },
    { href: '/prompts', label: 'Prompts', icon: TerminalSquare },
    { href: '/datasets', label: 'Datasets', icon: Database },
  ];

  return (
    <div className="mb-8 flex flex-col gap-4 rounded-[28px] border border-white/70 bg-white/75 p-4 shadow-xl shadow-violet-100/40 backdrop-blur md:flex-row md:items-center md:justify-between">
      <div className="flex items-center gap-3">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600 to-blue-500 text-white shadow-lg shadow-violet-200">
          <Sparkles className="h-5 w-5" />
        </div>
        <div>
          <div className="text-lg font-bold text-slate-950">Prompt Studio</div>
          <div className="text-xs text-slate-500">Codex × Claude 的 Prompt 评测平台</div>
        </div>
      </div>
      <nav className="flex flex-wrap gap-2">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <a
              key={item.href}
              href={item.href}
              className={`inline-flex items-center gap-2 rounded-2xl px-4 py-2 text-sm font-semibold transition ${
                item.active ? 'bg-slate-950 text-white' : 'bg-white/70 text-slate-600 hover:bg-white'
              }`}
            >
              <Icon className="h-4 w-4" />
              {item.label}
            </a>
          );
        })}
      </nav>
    </div>
  );
}

function SelectCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex w-full items-center justify-between rounded-2xl border border-white/80 bg-white/70 px-4 py-3 text-left shadow-sm backdrop-blur">
      <span>
        <span className="block text-xs font-medium text-slate-500">{label}</span>
        <span className="mt-1 block text-sm font-semibold text-slate-950">{value}</span>
      </span>
      <ChevronDown className="h-4 w-4 text-slate-400" />
    </div>
  );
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
        body: JSON.stringify({
          provider,
          model,
          systemPrompt,
          caseJson: parsedCase,
          expectedLabel,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || '评测请求失败');
      }
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '未知错误');
    } finally {
      setIsRunning(false);
    }
  }

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,#dbeafe,transparent_30%),radial-gradient(circle_at_top_right,#f5d0fe,transparent_30%),linear-gradient(180deg,#ffffff,#faf5ff_45%,#eef2ff)] px-5 py-6 text-slate-950 md:px-8">
      <div className="mx-auto max-w-7xl">
        <TopNav />

        <section className="mb-8 overflow-hidden rounded-[34px] border border-white/80 bg-white/70 p-7 shadow-2xl shadow-violet-100/60 backdrop-blur">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-violet-100 px-3 py-1 text-sm font-semibold text-violet-700">
                <WandSparkles className="h-4 w-4" /> Chat Prompt MVP · Model API 已接入
              </div>
              <h1 className="max-w-3xl text-4xl font-bold tracking-tight md:text-5xl">
                用 JSON case + CSV 标签，回归评测你的 Prompt。
              </h1>
              <p className="mt-4 max-w-2xl text-sm leading-6 text-slate-600 md:text-base">
                systemprompt 作为待测 Prompt，完整 case JSON 作为 userprompt，模型输出 goodcase / badcase 后与 CSV 的 case_category 自动对比。
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button onClick={runSingleCase} disabled={isRunning} className="inline-flex items-center gap-2 rounded-2xl bg-slate-950 px-5 py-3 text-sm font-bold text-white shadow-xl shadow-slate-300 disabled:cursor-not-allowed disabled:opacity-60">
                <Play className="h-4 w-4" />{isRunning ? '运行中...' : '运行当前 Case'}
              </button>
              <button className="inline-flex items-center gap-2 rounded-2xl border border-white/80 bg-white/80 px-5 py-3 text-sm font-bold text-slate-700 shadow-sm">
                <GitCompareArrows className="h-4 w-4" />版本 / Provider 对比
              </button>
            </div>
          </div>
        </section>

        <section className="grid gap-5 lg:grid-cols-[440px_1fr]">
          <aside className="space-y-5">
            <div className="rounded-[30px] border border-white/80 bg-white/75 p-5 shadow-xl shadow-blue-100/40 backdrop-blur">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold">运行配置</h2>
                  <p className="text-sm text-slate-500">当前先接入单 case 调用，批量调度和持久化下一步接数据库。</p>
                </div>
                <ShieldCheck className="h-5 w-5 text-emerald-500" />
              </div>
              <div className="space-y-3">
                <SelectCard label="Prompt" value="教学 badcase 判定器" />
                <SelectCard label="Dataset" value="数学课回归集 2026-08" />
                <label className="block text-xs font-bold text-slate-500">Provider</label>
                <select value={provider} onChange={(event) => {
                  const nextProvider = event.target.value as 'claude' | 'codex';
                  setProvider(nextProvider);
                  setModel(nextProvider === 'claude' ? 'claude-sonnet-4-6' : 'gpt-5');
                }} className="w-full rounded-2xl border border-white/80 bg-white/80 px-4 py-3 text-sm font-semibold outline-none ring-violet-200 focus:ring-4">
                  <option value="claude">Claude</option>
                  <option value="codex">Codex / OpenAI Compatible</option>
                </select>
                <label className="block text-xs font-bold text-slate-500">Model</label>
                <input value={model} onChange={(event) => setModel(event.target.value)} className="w-full rounded-2xl border border-white/80 bg-white/80 px-4 py-3 text-sm font-semibold outline-none ring-violet-200 focus:ring-4" />
                <label className="block text-xs font-bold text-slate-500">CSV 正确标签</label>
                <select value={expectedLabel} onChange={(event) => setExpectedLabel(event.target.value as 'goodcase' | 'badcase')} className="w-full rounded-2xl border border-white/80 bg-white/80 px-4 py-3 text-sm font-semibold outline-none ring-violet-200 focus:ring-4">
                  <option value="badcase">badcase</option>
                  <option value="goodcase">goodcase</option>
                </select>
              </div>
            </div>

            <div className="rounded-[30px] border border-white/80 bg-white/75 p-5 shadow-xl shadow-violet-100/40 backdrop-blur">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold">Case List</h2>
                  <p className="text-sm text-slate-500">仅 ready case 默认参与自动评分。</p>
                </div>
                <Search className="h-5 w-5 text-violet-500" />
              </div>
              <div className="space-y-3">
                {sampleCases.map((item) => (
                  <div key={item.id} className="rounded-2xl border border-slate-100 bg-white/80 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-semibold">{item.id}</span>
                      <span className="rounded-full bg-violet-100 px-2.5 py-1 text-xs font-semibold text-violet-700">{item.expected}</span>
                    </div>
                    <p className="mt-2 text-xs leading-5 text-slate-500">{item.note}</p>
                  </div>
                ))}
              </div>
            </div>
          </aside>

          <section className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {runStats.map((item) => (
                <div key={item.label} className="rounded-[26px] border border-white/80 bg-white/75 p-5 shadow-lg shadow-violet-100/30 backdrop-blur">
                  <div className="text-sm text-slate-500">{item.label}</div>
                  <div className="mt-3 text-3xl font-bold tracking-tight">{item.value}</div>
                  <div className="mt-2 text-xs font-medium text-violet-600">{item.hint}</div>
                </div>
              ))}
            </div>

            <div className="grid gap-5 xl:grid-cols-2">
              <div className="rounded-[30px] border border-white/80 bg-white/80 p-5 shadow-xl shadow-blue-100/40 backdrop-blur">
                <h2 className="text-xl font-bold">待测 systemprompt</h2>
                <textarea value={systemPrompt} onChange={(event) => setSystemPrompt(event.target.value)} className="mt-4 h-56 w-full rounded-2xl border border-slate-100 bg-white/80 p-4 text-sm leading-6 outline-none ring-violet-200 focus:ring-4" />
              </div>
              <div className="rounded-[30px] border border-white/80 bg-white/80 p-5 shadow-xl shadow-blue-100/40 backdrop-blur">
                <h2 className="text-xl font-bold">完整 case JSON（作为 userprompt）</h2>
                <textarea value={caseJson} onChange={(event) => setCaseJson(event.target.value)} className="mt-4 h-56 w-full rounded-2xl border border-slate-100 bg-white/80 p-4 font-mono text-xs leading-5 outline-none ring-violet-200 focus:ring-4" />
              </div>
            </div>

            <div className="rounded-[30px] border border-white/80 bg-white/80 p-5 shadow-xl shadow-blue-100/40 backdrop-blur">
              <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <h2 className="text-xl font-bold">单次运行结果</h2>
                  <p className="text-sm text-slate-500">调用 Model 平台 OpenAI 兼容接口，容错解析 goodcase / badcase。</p>
                </div>
                <span className="inline-flex items-center gap-2 rounded-full bg-emerald-100 px-3 py-1 text-sm font-bold text-emerald-700">
                  <RefreshCcw className="h-4 w-4" /> {isRunning ? 'running' : 'ready'}
                </span>
              </div>
              {error && (
                <div className="mb-4 flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
                  <AlertCircle className="mt-0.5 h-4 w-4" />
                  <div>{error}</div>
                </div>
              )}
              <div className="overflow-hidden rounded-2xl border border-slate-100 bg-white">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Provider</th>
                      <th className="px-4 py-3">期望</th>
                      <th className="px-4 py-3">解析标签</th>
                      <th className="px-4 py-3">结果</th>
                      <th className="px-4 py-3">耗时</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-t border-slate-100">
                      <td className="px-4 py-4 font-semibold">{String(result?.provider || provider)}</td>
                      <td className="px-4 py-4">{expectedLabel}</td>
                      <td className="px-4 py-4">{String(result?.predictedLabel || '-')}</td>
                      <td className="px-4 py-4">
                        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${
                          result?.matched === true
                            ? 'bg-emerald-100 text-emerald-700'
                            : result?.matched === false
                              ? 'bg-rose-100 text-rose-700'
                              : 'bg-slate-100 text-slate-600'
                        }`}>
                          {result?.matched === true ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                          {result?.matched === true ? '命中' : result?.matched === false ? '未命中' : '未运行'}
                        </span>
                      </td>
                      <td className="px-4 py-4 text-slate-500">{String(result?.latencyMs || '-')}ms</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div className="grid gap-5 xl:grid-cols-[1.05fr_0.95fr]">
              <div className="rounded-[30px] bg-gradient-to-br from-slate-950 to-violet-950 p-6 text-white shadow-xl shadow-violet-200">
                <div className="mb-5 flex items-center justify-between">
                  <div>
                    <p className="text-sm text-violet-200">Prompt Version × Provider</p>
                    <h2 className="mt-1 text-2xl font-bold">双维度对比矩阵</h2>
                  </div>
                  <BarChart3 className="h-7 w-7 text-violet-200" />
                </div>
                <div className="grid grid-cols-3 gap-2 text-sm">
                  <div className="text-violet-200">Version</div>
                  <div className="text-violet-200">Claude</div>
                  <div className="text-violet-200">Codex</div>
                  {versions.map((version) => (
                    <div key={version.name} className="contents">
                      <div className="rounded-2xl bg-white/10 px-3 py-3">{version.name}</div>
                      <div className="rounded-2xl bg-emerald-400/15 px-3 py-3 font-bold text-emerald-200">{version.claude}</div>
                      <div className="rounded-2xl bg-blue-400/15 px-3 py-3 font-bold text-blue-200">{version.codex}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-[30px] border border-white/80 bg-white/80 p-6 shadow-xl shadow-violet-100/40 backdrop-blur">
                <div className="mb-4 flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-violet-100 text-violet-700">
                    <Bot className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="font-bold">原始模型输出</h2>
                    <p className="text-sm text-slate-500">{provider} · {model}</p>
                  </div>
                </div>
                <pre className="min-h-44 whitespace-pre-wrap rounded-2xl bg-slate-950 p-4 text-xs leading-6 text-slate-100">
{String(result?.rawModelOutput || '运行后这里会展示模型原始输出。\n\n如果提示 MODEL_API_KEY 未配置，请在 Rush 环境变量面板中添加：\nMODEL_API_KEY=sk-mg-xxx\nMODEL_BASE_URL=https://model.zhenguanyu.com/v1')}
                </pre>
                <button className="mt-4 inline-flex items-center gap-2 rounded-2xl bg-violet-600 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-violet-200">
                  查看完整 Case <ArrowUpRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </section>
        </section>
      </div>
    </main>
  );
}
