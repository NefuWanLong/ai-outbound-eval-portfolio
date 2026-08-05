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
  Tags,
  TerminalSquare,
} from 'lucide-react';

const prompts = [
  { name: '教学 badcase 判定器', desc: '判断课堂互动回复是 goodcase 还是 badcase，只输出标签。', tags: ['课堂', 'badcase', '数学'], version: 'v13 zero-count-fix', updated: '12 分钟前' },
  { name: '板书收束规则检查器', desc: '重点识别 incremental-math-expression 是否在结束前完成数学等价收束。', tags: ['板书', '规则', 'Claude'], version: 'v4 board-converge', updated: '昨天' },
  { name: '学生追问处理评测器', desc: '评估老师是否正确处理学生打断、追问、沉默和口误。', tags: ['课堂', '追问'], version: 'v2 interrupt-fix', updated: '3 天前' },
];

const versions = [
  { version: 'v13 zero-count-fix', accuracy: '86.4%', note: '修正零个数解释规则', type: '正式版本' },
  { version: 'run-snapshot-20260805-1420', accuracy: '85.9%', note: '运行时自动快照', type: '运行快照' },
  { version: 'v12 baseline', accuracy: '82.0%', note: '初始基线版本', type: '正式版本' },
];

function Sidebar() {
  return (
    <aside className="hidden min-h-screen w-64 shrink-0 border-r border-slate-800 bg-slate-950 px-4 py-5 text-slate-300 lg:block">
      <div className="mb-8 flex items-center gap-3 px-2">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-sm font-black text-white">PE</div>
        <div><div className="text-sm font-bold text-white">PromptEval</div><div className="text-xs text-slate-500">Regression Console</div></div>
      </div>
      <nav className="space-y-1">
        <a href="/workbench" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-400 hover:bg-slate-900 hover:text-white"><TerminalSquare className="h-4 w-4" />评测工作台</a>
        <a href="/prompts" className="flex items-center gap-3 rounded-xl bg-blue-600 px-3 py-2.5 text-sm font-semibold text-white shadow-lg shadow-blue-950/40"><FileText className="h-4 w-4" />Prompt 管理</a>
        <a href="/datasets" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-400 hover:bg-slate-900 hover:text-white"><Tags className="h-4 w-4" />Dataset 管理</a>
      </nav>
    </aside>
  );
}

export default function PromptsPage() {
  return (
    <main className="flex min-h-screen bg-slate-100 text-slate-950">
      <Sidebar />
      <section className="min-w-0 flex-1">
        <header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-700"><TerminalSquare className="h-4 w-4" />Prompt Library</div>
              <h1 className="text-2xl font-bold tracking-tight">Prompt 管理</h1>
              <p className="mt-1 text-sm text-slate-500">管理 systemprompt、标签、手动版本和运行快照。</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <a href="/workbench" className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm">返回工作台</a>
              <button className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm"><Plus className="h-4 w-4" />新建 Prompt</button>
            </div>
          </div>
        </header>

        <div className="px-5 py-5 md:px-8">
          <section className="grid gap-5 xl:grid-cols-[390px_1fr]">
            <aside className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-4 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"><Search className="h-4 w-4" />搜索 Prompt 名称 / 描述 / 标签</div>
              <div className="space-y-3">
                {prompts.map((prompt, index) => (
                  <button key={prompt.name} className={`w-full rounded-xl border p-4 text-left transition ${index === 0 ? 'border-blue-300 bg-blue-50' : 'border-slate-200 bg-white hover:border-blue-200'}`}>
                    <div className="flex items-start justify-between gap-3"><div><h2 className="font-bold">{prompt.name}</h2><p className="mt-1 text-xs leading-5 text-slate-500">{prompt.desc}</p></div><Copy className="mt-1 h-4 w-4 text-slate-400" /></div>
                    <div className="mt-3 flex flex-wrap gap-1.5">{prompt.tags.map((tag) => <span key={tag} className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">{tag}</span>)}</div>
                    <div className="mt-3 flex items-center justify-between text-xs text-slate-500"><span>{prompt.version}</span><span>{prompt.updated}</span></div>
                  </button>
                ))}
              </div>
            </aside>

            <section className="space-y-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                  <div><h2 className="text-xl font-bold">教学 badcase 判定器</h2><p className="mt-1 text-sm text-slate-500">MVP 只做 Chat Prompt；运行时完整 case JSON 作为 userprompt。</p></div>
                  <div className="flex gap-2"><button className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700"><GitBranch className="h-4 w-4" />保存为新版本</button><button className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white"><Save className="h-4 w-4" />保存草稿</button></div>
                </div>
                <div className="grid gap-4 md:grid-cols-3">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4"><Tags className="mb-2 h-4 w-4 text-blue-600" /><div className="text-xs text-slate-500">标签</div><div className="mt-1 font-bold">课堂 / badcase / 数学</div></div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4"><Bot className="mb-2 h-4 w-4 text-blue-600" /><div className="text-xs text-slate-500">默认 Provider</div><div className="mt-1 font-bold">Claude + Codex</div></div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4"><CalendarClock className="mb-2 h-4 w-4 text-blue-600" /><div className="text-xs text-slate-500">最近运行</div><div className="mt-1 font-bold">86.4% · 12 分钟前</div></div>
                </div>
                <div className="mt-5"><label className="mb-2 block text-sm font-bold">systemprompt</label><div className="rounded-xl border border-slate-800 bg-slate-950 p-5 font-mono text-sm leading-7 text-slate-100">你是一个课堂教学 badcase 评测器。请阅读 userprompt 中的完整 JSON case，判断 output_messages 是否符合教学策略、板书规则和结束规则。最终只输出 goodcase 或 badcase。</div></div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="mb-5 flex items-center justify-between"><div><h2 className="text-base font-bold">版本记录</h2><p className="text-sm text-slate-500">手动版本 + 运行快照；内容相同则复用版本。</p></div><FileText className="h-5 w-5 text-blue-600" /></div>
                <div className="overflow-hidden rounded-xl border border-slate-200"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">版本</th><th className="px-4 py-3">说明</th><th className="px-4 py-3">准确率</th><th className="px-4 py-3">类型</th></tr></thead><tbody>{versions.map((item) => <tr key={item.version} className="border-t border-slate-200"><td className="px-4 py-3 font-bold">{item.version}</td><td className="px-4 py-3 text-slate-500">{item.note}</td><td className="px-4 py-3 font-bold text-emerald-700">{item.accuracy}</td><td className="px-4 py-3"><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700">{item.type}</span></td></tr>)}</tbody></table></div>
              </div>
            </section>
          </section>
        </div>
      </section>
    </main>
  );
}
