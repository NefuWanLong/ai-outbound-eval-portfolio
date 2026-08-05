'use client';

import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Database,
  FileJson,
  FolderUp,
  Link2,
  Plus,
  Search,
  Table2,
  Tags,
  TerminalSquare,
  Upload,
  XCircle,
} from 'lucide-react';

const datasets = [
  { name: '数学课回归集 2026-08', desc: '包含 goodcase / badcase 标签的课堂互动评测集。', total: 130, ready: 118, missingJson: 4, missingLabel: 8, active: true },
  { name: '板书规则专项集', desc: '覆盖 incremental-math-expression 收束、展示顺序和高亮规则。', total: 64, ready: 61, missingJson: 0, missingLabel: 3, active: false },
  { name: '学生追问干扰集', desc: '覆盖学生打断、沉默、口误、质疑听不懂等场景。', total: 42, ready: 39, missingJson: 2, missingLabel: 1, active: false },
];

const cases = [
  { id: 'case_001', json: '有', csv: '有', label: 'badcase', status: 'ready', desc: '模型把 4600000 描述为有 6 个 0' },
  { id: 'case_010', json: '有', csv: '有', label: 'goodcase', status: 'ready', desc: '标准 goodcase 样本' },
  { id: 'case_021', json: '有', csv: '缺失', label: '-', status: 'missing_label', desc: 'JSON 已导入但 CSV 没有对应标签' },
  { id: 'case_044', json: '缺失', csv: '有', label: 'badcase', status: 'missing_json', desc: 'CSV 有标签但缺少 JSON 输入' },
  { id: 'case_057', json: '无效', csv: '有', label: 'goodcase', status: 'invalid_json', desc: 'JSON 文件解析失败' },
];

const imports = [
  { title: '上传 JSON', desc: '一个 JSON 文件 = 一个 case', icon: FileJson },
  { title: '上传 JSON 文件夹', desc: '批量扫描文件夹内 .json', icon: FolderUp },
  { title: '上传 CSV 标签', desc: 'case_id + case_category', icon: Table2 },
  { title: '手动粘贴 JSON', desc: '快速调试单个 case', icon: ClipboardPaste },
];

function Sidebar() {
  return (
    <aside className="hidden min-h-screen w-64 shrink-0 border-r border-slate-800 bg-slate-950 px-4 py-5 text-slate-300 lg:block">
      <div className="mb-8 flex items-center gap-3 px-2"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-sm font-black text-white">PE</div><div><div className="text-sm font-bold text-white">PromptEval</div><div className="text-xs text-slate-500">Regression Console</div></div></div>
      <nav className="space-y-1">
        <a href="/workbench" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-400 hover:bg-slate-900 hover:text-white"><TerminalSquare className="h-4 w-4" />评测工作台</a>
        <a href="/prompts" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-400 hover:bg-slate-900 hover:text-white"><Tags className="h-4 w-4" />Prompt 管理</a>
        <a href="/datasets" className="flex items-center gap-3 rounded-xl bg-blue-600 px-3 py-2.5 text-sm font-semibold text-white shadow-lg shadow-blue-950/40"><Database className="h-4 w-4" />Dataset 管理</a>
      </nav>
    </aside>
  );
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    ready: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
    missing_label: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200',
    missing_json: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200',
    invalid_json: 'bg-slate-100 text-slate-700 ring-1 ring-slate-200',
  };
  return <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${map[status] ?? 'bg-slate-100 text-slate-600'}`}>{status}</span>;
}

export default function DatasetsPage() {
  return (
    <main className="flex min-h-screen bg-slate-100 text-slate-950">
      <Sidebar />
      <section className="min-w-0 flex-1">
        <header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div><div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-700"><Database className="h-4 w-4" />Dataset Center</div><h1 className="text-2xl font-bold tracking-tight">Dataset 管理</h1><p className="mt-1 text-sm text-slate-500">导入 JSON case 与 CSV 标签，生成可测试 Case List。</p></div>
            <div className="flex flex-wrap gap-2"><a href="/workbench" className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm">返回工作台</a><button className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm"><Plus className="h-4 w-4" />新建 Dataset</button></div>
          </div>
        </header>

        <div className="px-5 py-5 md:px-8">
          <section className="grid gap-5 xl:grid-cols-[360px_1fr]">
            <aside className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-4 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"><Search className="h-4 w-4" />搜索 Dataset / 标签 / 描述</div>
              <div className="space-y-3">{datasets.map((dataset) => <button key={dataset.name} className={`w-full rounded-xl border p-4 text-left transition ${dataset.active ? 'border-blue-300 bg-blue-50' : 'border-slate-200 bg-white hover:border-blue-200'}`}><div className="flex items-start justify-between gap-3"><div><h2 className="font-bold">{dataset.name}</h2><p className="mt-1 text-xs leading-5 text-slate-500">{dataset.desc}</p></div>{dataset.active ? <CheckCircle2 className="h-5 w-5 text-emerald-500" /> : <Database className="h-5 w-5 text-slate-300" />}</div><div className="mt-3 grid grid-cols-4 gap-2 text-center text-xs"><div className="rounded-lg bg-white p-2"><b>{dataset.total}</b><br />总数</div><div className="rounded-lg bg-white p-2"><b>{dataset.ready}</b><br />可测</div><div className="rounded-lg bg-white p-2"><b>{dataset.missingJson}</b><br />缺 JSON</div><div className="rounded-lg bg-white p-2"><b>{dataset.missingLabel}</b><br />缺标签</div></div></button>)}</div>
            </aside>

            <section className="space-y-5">
              <div className="grid gap-4 md:grid-cols-4">{imports.map((item) => { const Icon = item.icon; return <button key={item.title} className="rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-blue-300"><div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-blue-700"><Icon className="h-5 w-5" /></div><div className="font-bold">{item.title}</div><p className="mt-1 text-xs leading-5 text-slate-500">{item.desc}</p></button>; })}</div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between"><div><h2 className="text-xl font-bold">数学课回归集 2026-08</h2><p className="mt-1 text-sm text-slate-500">Case List 同时记录 JSON 和 CSV 标签；缺少任一项时不可测试。</p></div><button className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm"><Upload className="h-4 w-4" />导入数据</button></div>
                <div className="grid gap-4 md:grid-cols-4">{[['总 case', '130', Tags], ['可测试', '118', CheckCircle2], ['缺少 CSV 标签', '8', AlertTriangle], ['缺少 JSON', '4', XCircle]].map(([label, value, Icon]) => { const StatIcon = Icon as typeof Tags; return <div key={label as string} className="rounded-xl border border-slate-200 bg-slate-50 p-4"><StatIcon className="mb-2 h-4 w-4 text-blue-600" /><div className="text-xs text-slate-500">{label as string}</div><div className="mt-1 text-2xl font-bold">{value as string}</div></div>; })}</div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="mb-5 flex items-center justify-between"><div><h2 className="text-base font-bold">Case List</h2><p className="text-sm text-slate-500">CSV 字段：case_id, description, ground_truth, source_trace_url, case_category。</p></div><FileJson className="h-5 w-5 text-blue-600" /></div>
                <div className="overflow-hidden rounded-xl border border-slate-200 bg-white"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">case_id</th><th className="px-4 py-3">JSON</th><th className="px-4 py-3">CSV 标签</th><th className="px-4 py-3">正确答案</th><th className="px-4 py-3">状态</th><th className="px-4 py-3">说明</th></tr></thead><tbody>{cases.map((item) => <tr key={item.id} className="border-t border-slate-200"><td className="px-4 py-4 font-mono font-semibold">{item.id}</td><td className="px-4 py-4">{item.json}</td><td className="px-4 py-4">{item.csv}</td><td className="px-4 py-4">{item.label}</td><td className="px-4 py-4"><StatusBadge status={item.status} /></td><td className="px-4 py-4 text-slate-500"><div className="flex items-center gap-2"><span>{item.desc}</span>{item.status === 'ready' && <Link2 className="h-3.5 w-3.5 text-slate-300" />}</div></td></tr>)}</tbody></table></div>
              </div>
            </section>
          </section>
        </div>
      </section>
    </main>
  );
}
