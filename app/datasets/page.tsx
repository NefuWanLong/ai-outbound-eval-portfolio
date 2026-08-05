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
  Sparkles,
  Table2,
  Tags,
  Upload,
  XCircle,
} from 'lucide-react';

const datasets = [
  {
    name: '数学课回归集 2026-08',
    desc: '包含 goodcase / badcase 标签的课堂互动评测集。',
    total: 130,
    ready: 118,
    missingJson: 4,
    missingLabel: 8,
    active: true,
  },
  {
    name: '板书规则专项集',
    desc: '专门覆盖 incremental-math-expression 收束、展示顺序和高亮规则。',
    total: 64,
    ready: 61,
    missingJson: 0,
    missingLabel: 3,
    active: false,
  },
  {
    name: '学生追问干扰集',
    desc: '覆盖学生打断、沉默、口误、质疑听不懂等场景。',
    total: 42,
    ready: 39,
    missingJson: 2,
    missingLabel: 1,
    active: false,
  },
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

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    ready: 'bg-emerald-100 text-emerald-700',
    missing_label: 'bg-amber-100 text-amber-700',
    missing_json: 'bg-rose-100 text-rose-700',
    invalid_json: 'bg-slate-200 text-slate-700',
  };
  return (
    <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${map[status] ?? 'bg-slate-100 text-slate-600'}`}>
      {status}
    </span>
  );
}

export default function DatasetsPage() {
  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,#dbeafe,transparent_30%),radial-gradient(circle_at_top_right,#f5d0fe,transparent_28%),linear-gradient(180deg,#ffffff,#faf5ff_45%,#eef2ff)] px-5 py-6 text-slate-950 md:px-8">
      <div className="mx-auto max-w-7xl">
        <header className="mb-8 flex flex-col gap-5 rounded-[30px] border border-white/80 bg-white/75 p-6 shadow-xl shadow-violet-100/50 backdrop-blur md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-4">
            <div className="flex h-13 w-13 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600 to-blue-500 text-white shadow-lg shadow-violet-200">
              <Database className="h-6 w-6" />
            </div>
            <div>
              <div className="mb-1 inline-flex items-center gap-2 rounded-full bg-violet-100 px-3 py-1 text-xs font-bold text-violet-700">
                <Sparkles className="h-3.5 w-3.5" /> Dataset Center
              </div>
              <h1 className="text-3xl font-bold tracking-tight">Dataset 管理</h1>
              <p className="mt-1 text-sm text-slate-500">导入 JSON case 与 CSV 标签，生成可测试 Case List。</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <a href="/workbench" className="rounded-2xl bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm">返回工作台</a>
            <button className="inline-flex items-center gap-2 rounded-2xl bg-slate-950 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-slate-300">
              <Plus className="h-4 w-4" />新建 Dataset
            </button>
          </div>
        </header>

        <section className="grid gap-5 lg:grid-cols-[360px_1fr]">
          <aside className="space-y-4">
            <div className="rounded-[28px] border border-white/80 bg-white/75 p-4 shadow-xl shadow-blue-100/40 backdrop-blur">
              <div className="mb-4 flex items-center gap-2 rounded-2xl bg-slate-50 px-3 py-2 text-sm text-slate-500">
                <Search className="h-4 w-4" /> 搜索 Dataset / 标签 / 描述
              </div>
              <div className="space-y-3">
                {datasets.map((dataset) => (
                  <button
                    key={dataset.name}
                    className={`w-full rounded-2xl border p-4 text-left transition ${
                      dataset.active ? 'border-violet-200 bg-violet-50/80' : 'border-slate-100 bg-white/80 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h2 className="font-bold">{dataset.name}</h2>
                        <p className="mt-1 text-xs leading-5 text-slate-500">{dataset.desc}</p>
                      </div>
                      {dataset.active ? <CheckCircle2 className="h-5 w-5 text-emerald-500" /> : <Database className="h-5 w-5 text-slate-300" />}
                    </div>
                    <div className="mt-3 grid grid-cols-4 gap-2 text-center text-xs">
                      <div className="rounded-xl bg-white p-2"><b>{dataset.total}</b><br />总数</div>
                      <div className="rounded-xl bg-white p-2"><b>{dataset.ready}</b><br />可测</div>
                      <div className="rounded-xl bg-white p-2"><b>{dataset.missingJson}</b><br />缺 JSON</div>
                      <div className="rounded-xl bg-white p-2"><b>{dataset.missingLabel}</b><br />缺标签</div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </aside>

          <section className="space-y-5">
            <div className="grid gap-4 md:grid-cols-4">
              {imports.map((item) => {
                const Icon = item.icon;
                return (
                  <button key={item.title} className="rounded-[26px] border border-white/80 bg-white/75 p-5 text-left shadow-lg shadow-violet-100/30 backdrop-blur transition hover:-translate-y-0.5 hover:bg-white">
                    <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-2xl bg-violet-100 text-violet-700">
                      <Icon className="h-5 w-5" />
                    </div>
                    <div className="font-bold">{item.title}</div>
                    <p className="mt-1 text-xs leading-5 text-slate-500">{item.desc}</p>
                  </button>
                );
              })}
            </div>

            <div className="rounded-[30px] border border-white/80 bg-white/80 p-6 shadow-xl shadow-violet-100/40 backdrop-blur">
              <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <h2 className="text-2xl font-bold">数学课回归集 2026-08</h2>
                  <p className="mt-1 text-sm text-slate-500">Case List 同时记录 JSON 和 CSV 标签；缺少任一项时不可测试。</p>
                </div>
                <button className="inline-flex items-center gap-2 rounded-2xl bg-violet-600 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-violet-200">
                  <Upload className="h-4 w-4" />导入数据
                </button>
              </div>

              <div className="grid gap-4 md:grid-cols-4">
                {[
                  ['总 case', '130', Tags],
                  ['可测试', '118', CheckCircle2],
                  ['缺少 CSV 标签', '8', AlertTriangle],
                  ['缺少 JSON', '4', XCircle],
                ].map(([label, value, Icon]) => {
                  const StatIcon = Icon as typeof Tags;
                  return (
                    <div key={label as string} className="rounded-2xl bg-slate-50 p-4">
                      <StatIcon className="mb-2 h-4 w-4 text-violet-600" />
                      <div className="text-xs text-slate-500">{label as string}</div>
                      <div className="mt-1 text-2xl font-bold">{value as string}</div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-[30px] border border-white/80 bg-white/80 p-6 shadow-xl shadow-blue-100/40 backdrop-blur">
              <div className="mb-5 flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-bold">Case List</h2>
                  <p className="text-sm text-slate-500">CSV 字段：case_id, description, ground_truth, source_trace_url, case_category。</p>
                </div>
                <FileJson className="h-5 w-5 text-violet-500" />
              </div>
              <div className="overflow-hidden rounded-2xl border border-slate-100 bg-white">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-3">case_id</th>
                      <th className="px-4 py-3">JSON</th>
                      <th className="px-4 py-3">CSV 标签</th>
                      <th className="px-4 py-3">正确答案</th>
                      <th className="px-4 py-3">状态</th>
                      <th className="px-4 py-3">说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cases.map((item) => (
                      <tr key={item.id} className="border-t border-slate-100">
                        <td className="px-4 py-4 font-semibold">{item.id}</td>
                        <td className="px-4 py-4">{item.json}</td>
                        <td className="px-4 py-4">{item.csv}</td>
                        <td className="px-4 py-4">{item.label}</td>
                        <td className="px-4 py-4"><StatusBadge status={item.status} /></td>
                        <td className="px-4 py-4 text-slate-500">
                          <div className="flex items-center gap-2">
                            <span>{item.desc}</span>
                            {item.status === 'ready' && <Link2 className="h-3.5 w-3.5 text-slate-300" />}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </section>
      </div>
    </main>
  );
}
