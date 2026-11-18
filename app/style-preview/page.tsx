'use client';

import {
  Activity,
  BarChart3,
  Bot,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Code2,
  Database,
  FileJson,
  Gauge,
  Layers3,
  Play,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Tags,
  TerminalSquare,
  Upload,
  XCircle,
} from 'lucide-react';

const cases = [
  { id: 'case_001', label: 'badcase', status: '没问题', score: 'badcase', note: '计算零的个数错误' },
  { id: 'case_010', label: 'goodcase', status: '没问题', score: 'goodcase', note: '流程完整，标签正确' },
  { id: 'case_017', label: 'badcase', status: '有问题', score: 'goodcase', note: '没有识别板书收束问题' },
];

const metrics = [
  { label: '准确率', value: '86.4%', trend: '+4.2%' },
  { label: '可测试 Case', value: '118', trend: '12 缺标签' },
  { label: '运行中', value: '3', trend: '并发 3' },
  { label: '失败重试', value: '1', trend: '默认策略' },
];

const promptVersions = ['v12 baseline', 'v13 zero-count-fix', 'v14 board-rules'];

function ProfessionalPreview() {
  return (
    <section className="overflow-hidden rounded-[28px] border border-slate-200 bg-slate-50 shadow-sm">
      <div className="flex min-h-[720px] bg-slate-100 text-slate-900">
        <aside className="w-56 border-r border-slate-200 bg-white p-5">
          <div className="mb-8 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white">
              <Gauge className="h-5 w-5" />
            </div>
            <div>
              <div className="font-semibold">AI 外呼模型评测平台</div>
              <div className="text-xs text-slate-500">专业后台风</div>
            </div>
          </div>
          <nav className="space-y-1 text-sm">
            {[
              ['工作台', Activity],
              ['Prompts', TerminalSquare],
              ['Datasets', Database],
              ['Runs', BarChart3],
              ['设置', Settings2],
            ].map(([name, Icon], index) => {
              const NavIcon = Icon as typeof Activity;
              return (
                <div
                  key={name as string}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2.5 ${
                    index === 0 ? 'bg-indigo-50 text-indigo-700' : 'text-slate-600'
                  }`}
                >
                  <NavIcon className="h-4 w-4" />
                  {name as string}
                </div>
              );
            })}
          </nav>
        </aside>

        <main className="flex-1 p-6">
          <header className="mb-5 flex items-center justify-between">
            <div>
              <h2 className="text-2xl font-bold">评测工作台</h2>
              <p className="text-sm text-slate-500">Prompt Version × Dataset × Provider 双维度回归测试</p>
            </div>
            <button className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm">
              <Play className="h-4 w-4" />运行全部
            </button>
          </header>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {metrics.map((item) => (
              <div key={item.label} className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="text-xs text-slate-500">{item.label}</div>
                <div className="mt-2 text-2xl font-bold">{item.value}</div>
                <div className="mt-1 text-xs text-emerald-600">{item.trend}</div>
              </div>
            ))}
          </div>

          <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[0.9fr_1.1fr]">
            <div className="space-y-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-5">
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="font-semibold">运行配置</h3>
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                </div>
                <div className="space-y-3 text-sm">
                  {['Prompt: 教学 badcase 判定器', 'Version: v13 zero-count-fix', 'Dataset: 数学课回归集', 'Provider: Claude / claude-sonnet-4-5'].map((text) => (
                    <div key={text} className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2.5">
                      <span>{text}</span>
                      <ChevronDown className="h-4 w-4 text-slate-400" />
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5">
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="font-semibold">Case List</h3>
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <Search className="h-3.5 w-3.5" />筛选后运行
                  </div>
                </div>
                <div className="space-y-2">
                  {cases.map((item) => (
                    <div key={item.id} className="rounded-xl border border-slate-200 p-3 text-sm">
                      <div className="flex items-center justify-between">
                        <span className="font-medium">{item.id}</span>
                        <span className="rounded-full bg-slate-100 px-2 py-1 text-xs">{item.label}</span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">{item.note}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="font-semibold">运行结果</h3>
                <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-700">86.4% accuracy</span>
              </div>
              <div className="overflow-hidden rounded-xl border border-slate-200">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500">
                    <tr>
                      <th className="px-3 py-3">case_id</th>
                      <th className="px-3 py-3">期望</th>
                      <th className="px-3 py-3">输出</th>
                      <th className="px-3 py-3">结果</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cases.map((item) => (
                      <tr key={item.id} className="border-t border-slate-100">
                        <td className="px-3 py-3 font-medium">{item.id}</td>
                        <td className="px-3 py-3">{item.label}</td>
                        <td className="px-3 py-3">{item.score}</td>
                        <td className="px-3 py-3">
                          {item.status === '没问题' ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                          ) : (
                            <XCircle className="h-4 w-4 text-rose-600" />
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-5 rounded-2xl bg-slate-950 p-4 text-sm text-slate-100">
                <div className="mb-2 text-xs text-slate-400">Prompt × Provider 对比矩阵</div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="text-slate-400">Version</div>
                  <div className="text-slate-400">Claude</div>
                  <div className="text-slate-400">Codex</div>
                  {promptVersions.map((version, index) => (
                    <>
                      <div key={`${version}-name`} className="rounded-lg bg-white/5 px-2 py-2 text-left">{version}</div>
                      <div key={`${version}-claude`} className="rounded-lg bg-emerald-500/15 px-2 py-2 text-emerald-200">{82 + index * 3}%</div>
                      <div key={`${version}-codex`} className="rounded-lg bg-indigo-500/15 px-2 py-2 text-indigo-200">{76 + index * 4}%</div>
                    </>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    </section>
  );
}

function AiToolPreview() {
  return (
    <section className="overflow-hidden rounded-[32px] border border-violet-100 bg-white shadow-sm">
      <div className="min-h-[720px] bg-[radial-gradient(circle_at_top_left,#dbeafe,transparent_30%),radial-gradient(circle_at_top_right,#f5d0fe,transparent_30%),linear-gradient(180deg,#ffffff,#faf5ff)] p-7 text-slate-900">
        <header className="mb-8 flex items-center justify-between rounded-3xl border border-white/70 bg-white/70 px-5 py-4 shadow-sm backdrop-blur">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600 to-blue-500 text-white shadow-lg shadow-violet-200">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <div className="text-lg font-bold">Prompt Studio</div>
              <div className="text-xs text-slate-500">AI 工具风 · 更轻、更产品化</div>
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-full bg-slate-900 px-4 py-2 text-sm font-medium text-white">
            <Bot className="h-4 w-4" /> Run evaluation
          </div>
        </header>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[0.95fr_1.05fr]">
          <div className="space-y-5">
            <div className="rounded-[28px] border border-white/80 bg-white/75 p-6 shadow-xl shadow-violet-100/50 backdrop-blur">
              <div className="mb-4 inline-flex rounded-full bg-violet-100 px-3 py-1 text-xs font-semibold text-violet-700">Chat Prompt MVP</div>
              <h2 className="text-3xl font-bold tracking-tight">判断 case 是 goodcase 还是 badcase</h2>
              <p className="mt-3 text-sm leading-6 text-slate-500">完整 JSON 作为 user prompt，CSV 的 case_category 作为正确答案。适合快速比较 Claude 和 Codex 的判定稳定性。</p>
              <div className="mt-5 rounded-2xl bg-slate-950 p-4 font-mono text-xs leading-6 text-slate-100">
                <div className="text-violet-300">systemprompt</div>
                <div>你是一个课堂教学 badcase 评测器，只输出 goodcase 或 badcase。</div>
                <div className="mt-3 text-blue-300">userprompt</div>
                <div>{'{ "case_id": "case_001", "input_messages": [...] }'}</div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              {[
                ['Dataset', '数学课回归集', FileJson],
                ['CSV Labels', '118 / 130 matched', Tags],
                ['Provider', 'Claude + Codex', Bot],
                ['Concurrency', '3 · retry 1', Clock3],
              ].map(([label, value, Icon]) => {
                const CardIcon = Icon as typeof FileJson;
                return (
                  <div key={label as string} className="rounded-3xl border border-white/80 bg-white/70 p-5 shadow-sm backdrop-blur">
                    <CardIcon className="mb-3 h-5 w-5 text-violet-600" />
                    <div className="text-xs text-slate-500">{label as string}</div>
                    <div className="mt-1 font-semibold">{value as string}</div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-5">
            <div className="rounded-[28px] border border-white/80 bg-white/80 p-6 shadow-xl shadow-blue-100/50 backdrop-blur">
              <div className="mb-5 flex items-center justify-between">
                <div>
                  <h3 className="text-xl font-bold">实时运行</h3>
                  <p className="text-sm text-slate-500">输出解析：容错提取 goodcase / badcase</p>
                </div>
                <div className="rounded-full bg-emerald-100 px-3 py-1 text-sm font-semibold text-emerald-700">86.4%</div>
              </div>
              <div className="space-y-3">
                {cases.map((item, index) => (
                  <div key={item.id} className="rounded-2xl border border-slate-100 bg-white p-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <div className={`h-2.5 w-2.5 rounded-full ${index === 2 ? 'bg-rose-500' : 'bg-emerald-500'}`} />
                        <div className="font-semibold">{item.id}</div>
                      </div>
                      <div className="text-sm text-slate-500">expected {item.label}</div>
                    </div>
                    <div className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600">model: {item.score} · {item.note}</div>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-[28px] bg-gradient-to-br from-slate-950 to-violet-950 p-6 text-white shadow-xl shadow-violet-200">
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <div className="text-sm text-violet-200">Version lift</div>
                  <div className="text-3xl font-bold">+6.8%</div>
                </div>
                <BarChart3 className="h-8 w-8 text-violet-200" />
              </div>
              <div className="grid grid-cols-3 gap-3 text-sm">
                <div className="rounded-2xl bg-white/10 p-3">错变对<br /><span className="text-2xl font-bold">14</span></div>
                <div className="rounded-2xl bg-white/10 p-3">对变错<br /><span className="text-2xl font-bold">3</span></div>
                <div className="rounded-2xl bg-white/10 p-3">Hard cases<br /><span className="text-2xl font-bold">9</span></div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function MinimalPreview() {
  return (
    <section className="overflow-hidden rounded-3xl border border-zinc-300 bg-white shadow-sm">
      <div className="min-h-[720px] bg-white p-6 font-mono text-zinc-950">
        <header className="mb-6 border-b border-zinc-300 pb-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold">prompt-eval / workbench</h2>
              <p className="mt-1 text-sm text-zinc-500">极简工程风 · 清晰、直接、少装饰</p>
            </div>
            <button className="border border-zinc-950 px-4 py-2 text-sm font-bold">RUN SELECTED</button>
          </div>
        </header>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(300px,380px)_1fr]">
          <aside className="space-y-4">
            <div className="border border-zinc-300 p-4">
              <div className="mb-3 text-sm font-bold">CONFIG</div>
              {[
                ['prompt', 'teaching-badcase-classifier'],
                ['version', 'v13'],
                ['dataset', 'math-regression-2026-08'],
                ['provider', 'claude'],
                ['model', 'claude-sonnet-4-5'],
                ['concurrency', '3'],
                ['retry', '1'],
              ].map(([key, value]) => (
                <div key={key} className="grid grid-cols-[110px_1fr] border-t border-zinc-200 py-2 text-sm">
                  <span className="text-zinc-500">{key}</span>
                  <span>{value}</span>
                </div>
              ))}
            </div>

            <div className="border border-zinc-300 p-4">
              <div className="mb-3 flex items-center justify-between text-sm font-bold">
                <span>IMPORT</span>
                <Upload className="h-4 w-4" />
              </div>
              <div className="space-y-2 text-sm">
                <button className="w-full border border-zinc-300 px-3 py-2 text-left">upload json</button>
                <button className="w-full border border-zinc-300 px-3 py-2 text-left">upload json folder</button>
                <button className="w-full border border-zinc-300 px-3 py-2 text-left">upload csv labels</button>
                <button className="w-full border border-zinc-300 px-3 py-2 text-left">paste json manually</button>
              </div>
            </div>
          </aside>

          <main className="space-y-4">
            <div className="grid grid-cols-4 border border-zinc-300 text-sm">
              {metrics.map((item) => (
                <div key={item.label} className="border-r border-zinc-300 p-4 last:border-r-0">
                  <div className="text-zinc-500">{item.label}</div>
                  <div className="mt-2 text-2xl font-bold">{item.value}</div>
                  <div className="mt-1 text-xs">{item.trend}</div>
                </div>
              ))}
            </div>

            <div className="border border-zinc-300">
              <div className="border-b border-zinc-300 px-4 py-3 text-sm font-bold">CASE LIST</div>
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-zinc-300 bg-zinc-50">
                    <th className="px-3 py-2">case_id</th>
                    <th className="px-3 py-2">json</th>
                    <th className="px-3 py-2">csv_label</th>
                    <th className="px-3 py-2">predicted</th>
                    <th className="px-3 py-2">match</th>
                  </tr>
                </thead>
                <tbody>
                  {cases.map((item) => (
                    <tr key={item.id} className="border-b border-zinc-200 last:border-b-0">
                      <td className="px-3 py-3 font-bold">{item.id}</td>
                      <td className="px-3 py-3">yes</td>
                      <td className="px-3 py-3">{item.label}</td>
                      <td className="px-3 py-3">{item.score}</td>
                      <td className="px-3 py-3">{item.status === '没问题' ? 'true' : 'false'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="border border-zinc-300 p-4">
                <div className="mb-2 text-sm font-bold">RAW OUTPUT</div>
                <pre className="whitespace-pre-wrap text-xs leading-6 text-zinc-700">case_017\nexpected: badcase\nraw_model_output: goodcase\nreason: model failed to detect board convergence issue</pre>
              </div>
              <div className="border border-zinc-300 p-4">
                <div className="mb-2 text-sm font-bold">COMPARE</div>
                <pre className="whitespace-pre-wrap text-xs leading-6 text-zinc-700">v12 / claude: 82%\nv13 / claude: 86%\nv13 / codex : 81%\nchanged_wrong_to_right: 14</pre>
              </div>
            </div>
          </main>
        </div>
      </div>
    </section>
  );
}

export default function StylePreviewPage() {
  return (
    <main className="min-h-screen bg-zinc-950 px-6 py-8 text-white">
      <div className="mx-auto max-w-7xl">
        <div className="mb-8 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-sm text-zinc-300">
              <Layers3 className="h-4 w-4" /> AI 外呼模型评测平台视觉预览
            </div>
            <h1 className="text-4xl font-bold tracking-tight">选择一个最顺眼的 MVP 风格</h1>
            <p className="mt-3 max-w-2xl text-zinc-400">
              下面是三个不接真实数据的工作台静态预览。你可以直接告诉我选 1 / 2 / 3，我再按选中的方向继续做正式页面。
            </p>
          </div>
          <div className="rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-zinc-300">
            默认布局：左右双栏 · 首页：/workbench · Provider：Claude / Codex
          </div>
        </div>

        <div className="space-y-10">
          <div>
            <div className="mb-3 flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-500 text-sm font-bold">1</span>
              <div>
                <h2 className="text-xl font-bold">专业后台风</h2>
                <p className="text-sm text-zinc-400">信息密度高，适合 Dataset、Case、Run、准确率和对比报告长期管理。</p>
              </div>
            </div>
            <ProfessionalPreview />
          </div>

          <div>
            <div className="mb-3 flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-violet-500 text-sm font-bold">2</span>
              <div>
                <h2 className="text-xl font-bold">AI 工具风</h2>
                <p className="text-sm text-zinc-400">更轻、更现代，突出 Prompt 编辑与模型运行体验。</p>
              </div>
            </div>
            <AiToolPreview />
          </div>

          <div>
            <div className="mb-3 flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-600 text-sm font-bold">3</span>
              <div>
                <h2 className="text-xl font-bold">极简工程风</h2>
                <p className="text-sm text-zinc-400">少装饰、效率优先，更像内部工程工具。</p>
              </div>
            </div>
            <MinimalPreview />
          </div>
        </div>
      </div>
    </main>
  );
}
