'use client';

import {
  Bot,
  CalendarClock,
  Copy,
  FileText,
  GitBranch,
  Plus,
  Save,
  Search,
  Sparkles,
  Tags,
  TerminalSquare,
} from 'lucide-react';

const prompts = [
  {
    name: '教学 badcase 判定器',
    desc: '判断课堂互动回复是 goodcase 还是 badcase，只输出标签。',
    tags: ['课堂', 'badcase', '数学'],
    version: 'v13 zero-count-fix',
    updated: '12 分钟前',
  },
  {
    name: '板书收束规则检查器',
    desc: '重点识别 incremental-math-expression 是否在结束前完成数学等价收束。',
    tags: ['板书', '规则', 'Claude'],
    version: 'v4 board-converge',
    updated: '昨天',
  },
  {
    name: '学生追问处理评测器',
    desc: '评估老师是否正确处理学生打断、追问、沉默和口误。',
    tags: ['课堂', '追问'],
    version: 'v2 interrupt-fix',
    updated: '3 天前',
  },
];

const versions = [
  { version: 'v13 zero-count-fix', accuracy: '86.4%', note: '修正零个数解释规则', type: '正式版本' },
  { version: 'run-snapshot-20260805-1420', accuracy: '85.9%', note: '运行时自动快照', type: '运行快照' },
  { version: 'v12 baseline', accuracy: '82.0%', note: '初始基线版本', type: '正式版本' },
];

export default function PromptsPage() {
  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,#ede9fe,transparent_30%),radial-gradient(circle_at_top_right,#bfdbfe,transparent_28%),linear-gradient(180deg,#ffffff,#f8f5ff_50%,#eef2ff)] px-5 py-6 text-slate-950 md:px-8">
      <div className="mx-auto max-w-7xl">
        <header className="mb-8 flex flex-col gap-5 rounded-[30px] border border-white/80 bg-white/75 p-6 shadow-xl shadow-violet-100/50 backdrop-blur md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex h-13 w-13 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600 to-blue-500 text-white shadow-lg shadow-violet-200">
              <TerminalSquare className="h-6 w-6" />
            </div>
            <div>
              <div className="mb-1 inline-flex items-center gap-2 rounded-full bg-violet-100 px-3 py-1 text-xs font-bold text-violet-700">
                <Sparkles className="h-3.5 w-3.5" /> Prompt Library
              </div>
              <h1 className="text-3xl font-bold tracking-tight">Prompt 管理</h1>
              <p className="mt-1 text-sm text-slate-500">管理 systemprompt、标签、手动版本和运行快照。</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <a href="/workbench" className="rounded-2xl bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm">返回工作台</a>
            <button className="inline-flex items-center gap-2 rounded-2xl bg-slate-950 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-slate-300">
              <Plus className="h-4 w-4" />新建 Prompt
            </button>
          </div>
        </header>

        <section className="grid gap-5 lg:grid-cols-[390px_1fr]">
          <aside className="space-y-4">
            <div className="rounded-[28px] border border-white/80 bg-white/75 p-4 shadow-xl shadow-blue-100/40 backdrop-blur">
              <div className="mb-4 flex items-center gap-2 rounded-2xl bg-slate-50 px-3 py-2 text-sm text-slate-500">
                <Search className="h-4 w-4" /> 搜索 Prompt 名称 / 描述 / 标签
              </div>
              <div className="space-y-3">
                {prompts.map((prompt, index) => (
                  <button
                    key={prompt.name}
                    className={`w-full rounded-2xl border p-4 text-left transition ${
                      index === 0 ? 'border-violet-200 bg-violet-50/80' : 'border-slate-100 bg-white/80 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h2 className="font-bold">{prompt.name}</h2>
                        <p className="mt-1 text-xs leading-5 text-slate-500">{prompt.desc}</p>
                      </div>
                      <Copy className="mt-1 h-4 w-4 text-slate-400" />
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {prompt.tags.map((tag) => (
                        <span key={tag} className="rounded-full bg-white px-2 py-1 text-xs font-semibold text-violet-700">{tag}</span>
                      ))}
                    </div>
                    <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
                      <span>{prompt.version}</span>
                      <span>{prompt.updated}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </aside>

          <section className="space-y-5">
            <div className="rounded-[30px] border border-white/80 bg-white/80 p-6 shadow-xl shadow-violet-100/40 backdrop-blur">
              <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <h2 className="text-2xl font-bold">教学 badcase 判定器</h2>
                  <p className="mt-1 text-sm text-slate-500">MVP 只做 Chat Prompt；运行时完整 case JSON 作为 userprompt。</p>
                </div>
                <div className="flex gap-2">
                  <button className="inline-flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">
                    <GitBranch className="h-4 w-4" />保存为新版本
                  </button>
                  <button className="inline-flex items-center gap-2 rounded-2xl bg-violet-600 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-violet-200">
                    <Save className="h-4 w-4" />保存草稿
                  </button>
                </div>
              </div>

              <div className="grid gap-4 md:grid-cols-3">
                <div className="rounded-2xl bg-violet-50 p-4">
                  <Tags className="mb-2 h-4 w-4 text-violet-600" />
                  <div className="text-xs text-slate-500">标签</div>
                  <div className="mt-1 font-bold">课堂 / badcase / 数学</div>
                </div>
                <div className="rounded-2xl bg-blue-50 p-4">
                  <Bot className="mb-2 h-4 w-4 text-blue-600" />
                  <div className="text-xs text-slate-500">默认 Provider</div>
                  <div className="mt-1 font-bold">Claude + Codex</div>
                </div>
                <div className="rounded-2xl bg-emerald-50 p-4">
                  <CalendarClock className="mb-2 h-4 w-4 text-emerald-600" />
                  <div className="text-xs text-slate-500">最近运行</div>
                  <div className="mt-1 font-bold">86.4% · 12 分钟前</div>
                </div>
              </div>

              <div className="mt-5">
                <label className="mb-2 block text-sm font-bold">systemprompt</label>
                <div className="rounded-[24px] border border-slate-100 bg-slate-950 p-5 font-mono text-sm leading-7 text-slate-100 shadow-inner">
                  你是一个课堂教学 badcase 评测器。请阅读 userprompt 中的完整 JSON case，判断 output_messages 是否符合教学策略、板书规则和结束规则。最终只输出 goodcase 或 badcase。
                </div>
              </div>
            </div>

            <div className="rounded-[30px] border border-white/80 bg-white/80 p-6 shadow-xl shadow-blue-100/40 backdrop-blur">
              <div className="mb-5 flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-bold">版本记录</h2>
                  <p className="text-sm text-slate-500">手动版本 + 运行快照；内容相同则复用版本。</p>
                </div>
                <FileText className="h-5 w-5 text-violet-500" />
              </div>
              <div className="space-y-3">
                {versions.map((item) => (
                  <div key={item.version} className="grid gap-3 rounded-2xl border border-slate-100 bg-white/80 p-4 md:grid-cols-[1fr_120px_130px] md:items-center">
                    <div>
                      <div className="font-bold">{item.version}</div>
                      <div className="mt-1 text-sm text-slate-500">{item.note}</div>
                    </div>
                    <div className="text-sm font-bold text-emerald-600">{item.accuracy}</div>
                    <div className="rounded-full bg-slate-100 px-3 py-1 text-center text-xs font-semibold text-slate-600">{item.type}</div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </section>
      </div>
    </main>
  );
}
