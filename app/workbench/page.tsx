'use client';

import {
  Activity,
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

const cases = [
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

const runStats = [
  { label: '准确率', value: '86.4%', hint: '+6.8% vs v12' },
  { label: '可测试 Case', value: '118', hint: '总计 130' },
  { label: '未参与', value: '12', hint: '缺标签 8 / 缺 JSON 4' },
  { label: '运行配置', value: '3×', hint: '重试 1 次' },
];

const versions = [
  { name: 'v12 baseline', claude: '82.0%', codex: '76.5%' },
  { name: 'v13 zero-count-fix', claude: '86.4%', codex: '81.2%' },
  { name: 'v14 board-rules', claude: '89.1%', codex: '84.8%' },
];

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
    <button className="flex w-full items-center justify-between rounded-2xl border border-white/80 bg-white/70 px-4 py-3 text-left shadow-sm backdrop-blur transition hover:bg-white">
      <span>
        <span className="block text-xs font-medium text-slate-500">{label}</span>
        <span className="mt-1 block text-sm font-semibold text-slate-950">{value}</span>
      </span>
      <ChevronDown className="h-4 w-4 text-slate-400" />
    </button>
  );
}

export default function WorkbenchPage() {
  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,#dbeafe,transparent_30%),radial-gradient(circle_at_top_right,#f5d0fe,transparent_30%),linear-gradient(180deg,#ffffff,#faf5ff_45%,#eef2ff)] px-5 py-6 text-slate-950 md:px-8">
      <div className="mx-auto max-w-7xl">
        <TopNav />

        <section className="mb-8 overflow-hidden rounded-[34px] border border-white/80 bg-white/70 p-7 shadow-2xl shadow-violet-100/60 backdrop-blur">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <div className="mb-4 inline-flex items-center gap-2 rounded-full bg-violet-100 px-3 py-1 text-sm font-semibold text-violet-700">
                <WandSparkles className="h-4 w-4" /> Chat Prompt MVP
              </div>
              <h1 className="max-w-3xl text-4xl font-bold tracking-tight md:text-5xl">
                用 JSON case + CSV 标签，回归评测你的 Prompt。
              </h1>
              <p className="mt-4 max-w-2xl text-sm leading-6 text-slate-600 md:text-base">
                systemprompt 作为待测 Prompt，完整 case JSON 作为 userprompt，模型输出 goodcase / badcase 后与 CSV 的 case_category 自动对比。
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <button className="inline-flex items-center gap-2 rounded-2xl bg-slate-950 px-5 py-3 text-sm font-bold text-white shadow-xl shadow-slate-300">
                <Play className="h-4 w-4" />运行全部可测试 Case
              </button>
              <button className="inline-flex items-center gap-2 rounded-2xl border border-white/80 bg-white/80 px-5 py-3 text-sm font-bold text-slate-700 shadow-sm">
                <GitCompareArrows className="h-4 w-4" />版本 / Provider 对比
              </button>
            </div>
          </div>
        </section>

        <section className="grid gap-5 lg:grid-cols-[420px_1fr]">
          <aside className="space-y-5">
            <div className="rounded-[30px] border border-white/80 bg-white/75 p-5 shadow-xl shadow-blue-100/40 backdrop-blur">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-bold">运行配置</h2>
                  <p className="text-sm text-slate-500">Prompt 与 Dataset 完全独立，运行时临时组合。</p>
                </div>
                <ShieldCheck className="h-5 w-5 text-emerald-500" />
              </div>
              <div className="space-y-3">
                <SelectCard label="Prompt" value="教学 badcase 判定器" />
                <SelectCard label="Prompt Version" value="v13 zero-count-fix" />
                <SelectCard label="Dataset" value="数学课回归集 2026-08" />
                <SelectCard label="Provider" value="Claude / claude-sonnet-4-5" />
                <div className="grid grid-cols-2 gap-3">
                  <SelectCard label="并发数" value="3" />
                  <SelectCard label="失败重试" value="1 次" />
                </div>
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
                {cases.map((item) => (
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

            <div className="rounded-[30px] border border-white/80 bg-white/80 p-5 shadow-xl shadow-blue-100/40 backdrop-blur">
              <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <h2 className="text-xl font-bold">实时运行结果</h2>
                  <p className="text-sm text-slate-500">容错解析模型输出中的 goodcase / badcase，并保留原始输出。</p>
                </div>
                <span className="inline-flex items-center gap-2 rounded-full bg-emerald-100 px-3 py-1 text-sm font-bold text-emerald-700">
                  <RefreshCcw className="h-4 w-4" /> running · 27 / 118
                </span>
              </div>
              <div className="overflow-hidden rounded-2xl border border-slate-100 bg-white">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-3">case_id</th>
                      <th className="px-4 py-3">期望</th>
                      <th className="px-4 py-3">模型输出</th>
                      <th className="px-4 py-3">结果</th>
                      <th className="px-4 py-3">耗时</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cases.map((item, index) => (
                      <tr key={item.id} className="border-t border-slate-100">
                        <td className="px-4 py-4 font-semibold">{item.id}</td>
                        <td className="px-4 py-4">{item.expected}</td>
                        <td className="px-4 py-4">{item.predicted}</td>
                        <td className="px-4 py-4">
                          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${
                            item.status === '命中'
                              ? 'bg-emerald-100 text-emerald-700'
                              : item.status === '解析失败'
                                ? 'bg-amber-100 text-amber-700'
                                : 'bg-rose-100 text-rose-700'
                          }`}>
                            {item.status === '命中' ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                            {item.status}
                          </span>
                        </td>
                        <td className="px-4 py-4 text-slate-500">{1200 + index * 180}ms</td>
                      </tr>
                    ))}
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
                    <p className="text-sm text-slate-500">case_017 · Claude</p>
                  </div>
                </div>
                <pre className="min-h-44 whitespace-pre-wrap rounded-2xl bg-slate-950 p-4 text-xs leading-6 text-slate-100">
{`这是一个 goodcase\n\n解析结果：goodcase\n期望标签：badcase\n结论：未命中\n备注：模型未识别板书状态未收束的问题。`}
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
