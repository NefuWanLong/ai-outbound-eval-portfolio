'use client';

import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, ClipboardPaste, Database, FileJson, FolderUp, Link2, Plus, Search, Table2, Tags, TerminalSquare, Trash2, Upload, XCircle } from 'lucide-react';

type Dataset = { id: string; name: string; description: string | null; tags: string[]; totalCases?: number; readyCases?: number; missingJsonCases?: number; missingLabelCases?: number; invalidCases?: number };
type CaseItem = { id: string; datasetId: string; caseId: string; caseJson: unknown; csvLabel: string | null; csvDescription: string | null; csvGroundTruth: string | null; csvSourceTraceUrl: string | null; status: string; testable: boolean; versionNo: number };
type ImportReport = { total?: number; success?: number; errors?: Array<{ file?: string; caseId?: string; error: string }>; skipped?: string[]; versioned?: string[]; overwritten?: string[]; missingJson?: number; missingLabel?: number; invalidLabel?: number } | null;

const statusLabels: Record<string, string> = { ready: '可测试', missing_label: '缺答案', missing_json: '缺 JSON', invalid_json: 'JSON 无效', invalid_label: '标签无效', duplicate_pending: '重复待处理' };

function Sidebar() {
  return <aside className="hidden min-h-screen w-64 shrink-0 border-r border-slate-800 bg-slate-950 px-4 py-5 text-slate-300 lg:block"><div className="mb-8 flex items-center gap-3 px-2"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-sm font-black text-white">PE</div><div><div className="text-sm font-bold text-white">PromptEval</div><div className="text-xs text-slate-500">Regression Console</div></div></div><nav className="space-y-1"><a href="/workbench" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-400 hover:bg-slate-900 hover:text-white"><TerminalSquare className="h-4 w-4" />评测工作台</a><a href="/prompts" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-400 hover:bg-slate-900 hover:text-white"><Tags className="h-4 w-4" />Prompt 管理</a><a href="/datasets" className="flex items-center gap-3 rounded-xl bg-blue-600 px-3 py-2.5 text-sm font-semibold text-white shadow-lg shadow-blue-950/40"><Database className="h-4 w-4" />Dataset 管理</a></nav></aside>;
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = { ready: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200', missing_label: 'bg-amber-50 text-amber-700 ring-1 ring-amber-200', missing_json: 'bg-rose-50 text-rose-700 ring-1 ring-rose-200', invalid_json: 'bg-slate-100 text-slate-700 ring-1 ring-slate-200', invalid_label: 'bg-orange-50 text-orange-700 ring-1 ring-orange-200' };
  return <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${map[status] ?? 'bg-slate-100 text-slate-600'}`}>{statusLabels[status] || status}</span>;
}

function formatReport(report: ImportReport) {
  if (!report) return '';
  const parts = [`总数 ${report.total ?? 0}`, `成功 ${report.success ?? 0}`];
  if (report.overwritten?.length) parts.push(`覆盖 ${report.overwritten.length}`);
  if (report.versioned?.length) parts.push(`新版本 ${report.versioned.length}`);
  if (report.skipped?.length) parts.push(`跳过 ${report.skipped.length}`);
  if (report.errors?.length) parts.push(`错误 ${report.errors.length}`);
  return parts.join(' · ');
}

export default function DatasetsPage() {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [labelFilter, setLabelFilter] = useState('');
  const [message, setMessage] = useState('');
  const [report, setReport] = useState<ImportReport>(null);
  const [duplicateStrategy, setDuplicateStrategy] = useState<'overwrite' | 'skip' | 'version'>('overwrite');
  const [manualOpen, setManualOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [newDatasetName, setNewDatasetName] = useState('');
  const [newDatasetDescription, setNewDatasetDescription] = useState('');
  const [newDatasetTags, setNewDatasetTags] = useState('');
  const [creatingDataset, setCreatingDataset] = useState(false);
  const [manualJson, setManualJson] = useState('');
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (folderInputRef.current) folderInputRef.current.setAttribute('webkitdirectory', 'true');
  }, []);

  async function loadDatasets(nextSelectedId?: string) {
    const res = await fetch('/api/datasets');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '加载 Dataset 失败');
    const list = data.datasets || [];
    setDatasets(list);
    const id = nextSelectedId ?? (selectedId || list[0]?.id || '');
    setSelectedId(id);
    if (id) await loadCases(id);
    else setCases([]);
  }

  async function loadCases(datasetId = selectedId) {
    if (!datasetId) return;
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (statusFilter) params.set('status', statusFilter);
    if (labelFilter) params.set('label', labelFilter);
    const res = await fetch(`/api/datasets/${datasetId}/cases?${params.toString()}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '加载 Case List 失败');
    setCases(data.cases || []);
  }

  useEffect(() => { loadDatasets().catch((e) => setMessage(e.message)); }, []);
  useEffect(() => { if (selectedId) loadCases().catch((e) => setMessage(e.message)); }, [selectedId, statusFilter, labelFilter]);

  async function createDataset(event?: FormEvent) {
    event?.preventDefault();
    const name = newDatasetName.trim();
    if (!name) { setMessage('请输入 Dataset 名称'); return; }
    setCreatingDataset(true);
    const res = await fetch('/api/datasets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description: newDatasetDescription.trim(), tags: newDatasetTags })
    });
    const data = await res.json();
    setCreatingDataset(false);
    if (!res.ok) { setMessage(data.error || '创建失败'); return; }
    setMessage('Dataset 已创建');
    setCreateOpen(false);
    setNewDatasetName('');
    setNewDatasetDescription('');
    setNewDatasetTags('');
    await loadDatasets(data.dataset.id);
  }

  async function deleteDataset() {
    if (!selectedId || !window.confirm('确认删除这个 Dataset、Case 和相关运行记录？')) return;
    const res = await fetch(`/api/datasets/${selectedId}`, { method: 'DELETE' });
    setMessage(res.ok ? 'Dataset 已删除' : '删除失败');
    setSelectedId(''); setCases([]); await loadDatasets('');
  }

  async function uploadJson(files: FileList | null) {
    if (!selectedId || !files?.length) return;
    const form = new FormData();
    Array.from(files).forEach((file) => form.append('files', file));
    form.append('duplicateStrategy', duplicateStrategy);
    setMessage('JSON 导入中...');
    const res = await fetch(`/api/datasets/${selectedId}/import-json`, { method: 'POST', body: form });
    const data = await res.json();
    setReport(data.report || null);
    setMessage(res.ok ? `JSON 导入完成：${formatReport(data.report)}` : data.error || 'JSON 导入失败');
    await loadDatasets(selectedId);
  }

  async function uploadCsv(files: FileList | null) {
    if (!selectedId || !files?.[0]) return;
    const form = new FormData();
    form.append('file', files[0]);
    setMessage('CSV 导入中...');
    const res = await fetch(`/api/datasets/${selectedId}/import-csv`, { method: 'POST', body: form });
    const data = await res.json();
    setReport(data.report || null);
    setMessage(res.ok ? `CSV 导入完成：${formatReport(data.report)}` : data.error || 'CSV 导入失败');
    await loadDatasets(selectedId);
  }

  async function pasteManualJson() {
    if (!selectedId) return;
    let parsed: unknown;
    try { parsed = JSON.parse(manualJson); } catch { setMessage('手动 JSON 解析失败'); return; }
    const res = await fetch(`/api/datasets/${selectedId}/cases`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ caseJson: parsed, duplicateStrategy }) });
    const data = await res.json();
    setMessage(res.ok ? '手动 JSON 已保存' : data.error || '保存失败');
    if (res.ok) { setManualOpen(false); setManualJson(''); await loadDatasets(selectedId); }
  }

  function handleSearchSubmit(e: React.FormEvent) { e.preventDefault(); loadCases().catch((err) => setMessage(err.message)); }

  const selected = datasets.find((item) => item.id === selectedId);
  const filteredDatasets = datasets.filter((item) => `${item.name} ${item.description || ''} ${(item.tags || []).join(' ')}`.toLowerCase().includes(search.toLowerCase()));
  const statCards = [
    ['总 case', selected?.totalCases || 0, Tags], ['可测试', selected?.readyCases || 0, CheckCircle2], ['缺少正确答案', selected?.missingLabelCases || 0, AlertTriangle], ['缺少 JSON', selected?.missingJsonCases || 0, XCircle],
  ] as const;

  return <main className="flex min-h-screen bg-slate-100 text-slate-950"><Sidebar /><section className="min-w-0 flex-1"><header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8"><div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between"><div><div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-700"><Database className="h-4 w-4" />Dataset Center</div><h1 className="text-2xl font-bold tracking-tight">Dataset 管理</h1><p className="mt-1 text-sm text-slate-500">导入 JSON case 与 CSV 正确答案，生成可测试 Case List。</p></div><div className="flex flex-wrap gap-2"><a href="/workbench" className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm">返回工作台</a><button onClick={() => setCreateOpen(true)} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm"><Plus className="h-4 w-4" />新建 Dataset</button></div></div></header><div className="px-5 py-5 md:px-8">{message && <div className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold">{message}</div>}<section className="grid gap-5 xl:grid-cols-[360px_1fr]"><aside className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><form onSubmit={handleSearchSubmit} className="mb-4 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"><Search className="h-4 w-4" /><input value={search} onChange={(e) => setSearch(e.target.value)} className="w-full bg-transparent outline-none" placeholder="搜索 Dataset / Case" /></form><div className="space-y-3">{filteredDatasets.map((dataset) => <button key={dataset.id} onClick={() => setSelectedId(dataset.id)} className={`w-full rounded-xl border p-4 text-left transition ${dataset.id === selectedId ? 'border-blue-300 bg-blue-50' : 'border-slate-200 bg-white hover:border-blue-200'}`}><div className="flex items-start justify-between gap-3"><div><h2 className="font-bold">{dataset.name}</h2><p className="mt-1 text-xs leading-5 text-slate-500">{dataset.description || '暂无描述'}</p></div>{dataset.id === selectedId ? <CheckCircle2 className="h-5 w-5 text-emerald-500" /> : <Database className="h-5 w-5 text-slate-300" />}</div><div className="mt-3 grid grid-cols-4 gap-2 text-center text-xs"><div className="rounded-lg bg-white p-2"><b>{dataset.totalCases || 0}</b><br />总数</div><div className="rounded-lg bg-white p-2"><b>{dataset.readyCases || 0}</b><br />可测</div><div className="rounded-lg bg-white p-2"><b>{dataset.missingJsonCases || 0}</b><br />缺 JSON</div><div className="rounded-lg bg-white p-2"><b>{dataset.missingLabelCases || 0}</b><br />缺标签</div></div></button>)}</div>{datasets.length === 0 && <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">暂无 Dataset，请先新建。</div>}</aside><section className="space-y-5"><div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between"><div><h2 className="text-xl font-bold">{selected?.name || '请选择或新建 Dataset'}</h2><p className="mt-1 text-sm text-slate-500">重复 case_id 处理策略：覆盖 / 跳过 / 另存版本。</p></div><div className="flex flex-wrap gap-2"><select value={duplicateStrategy} onChange={(e) => setDuplicateStrategy(e.target.value as 'overwrite' | 'skip' | 'version')} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"><option value="overwrite">重复时覆盖</option><option value="skip">重复时跳过</option><option value="version">重复时新版本</option></select><button onClick={deleteDataset} disabled={!selectedId} className="rounded-xl border border-rose-200 px-3 py-2 text-rose-700 disabled:opacity-40"><Trash2 className="h-4 w-4" /></button></div></div><div className="grid gap-4 md:grid-cols-4"><button disabled={!selectedId} onClick={() => jsonInputRef.current?.click()} className="rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-blue-300 disabled:opacity-40"><FileJson className="mb-3 h-5 w-5 text-blue-700" /><div className="font-bold">上传 JSON</div><p className="mt-1 text-xs leading-5 text-slate-500">一个 JSON 文件 = 一个 case</p></button><button disabled={!selectedId} onClick={() => folderInputRef.current?.click()} className="rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-blue-300 disabled:opacity-40"><FolderUp className="mb-3 h-5 w-5 text-blue-700" /><div className="font-bold">上传 JSON 文件夹</div><p className="mt-1 text-xs leading-5 text-slate-500">批量扫描文件夹内 .json</p></button><button disabled={!selectedId} onClick={() => csvInputRef.current?.click()} className="rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-blue-300 disabled:opacity-40"><Table2 className="mb-3 h-5 w-5 text-blue-700" /><div className="font-bold">上传 CSV 答案</div><p className="mt-1 text-xs leading-5 text-slate-500">description=正确答案，case_category=标签</p></button><button disabled={!selectedId} onClick={() => setManualOpen(true)} className="rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-blue-300 disabled:opacity-40"><ClipboardPaste className="mb-3 h-5 w-5 text-blue-700" /><div className="font-bold">手动粘贴 JSON</div><p className="mt-1 text-xs leading-5 text-slate-500">快速添加单个 case</p></button></div><input ref={jsonInputRef} type="file" accept=".json,application/json" multiple className="hidden" onChange={(e: ChangeEvent<HTMLInputElement>) => uploadJson(e.target.files)} /><input ref={folderInputRef} type="file" accept=".json,application/json" multiple className="hidden" onChange={(e: ChangeEvent<HTMLInputElement>) => uploadJson(e.target.files)} /><input ref={csvInputRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e: ChangeEvent<HTMLInputElement>) => uploadCsv(e.target.files)} />{report && <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm"><div className="font-bold">最近导入报告：{formatReport(report)}</div>{report.errors?.length ? <ul className="mt-2 list-disc space-y-1 pl-5 text-rose-700">{report.errors.slice(0, 5).map((err, index) => <li key={index}>{err.file || err.caseId || 'unknown'}：{err.error}</li>)}</ul> : null}</div>}</div><div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between"><div><h2 className="text-xl font-bold">{selected?.name || 'Dataset 概览'}</h2><p className="mt-1 text-sm text-slate-500">Case List 同时记录 JSON、CSV 正确答案和标签；缺少 JSON 或有效标签时不可测试。</p></div><div className="flex gap-2"><select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"><option value="">全部状态</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><select value={labelFilter} onChange={(e) => setLabelFilter(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold"><option value="">全部标签</option><option value="goodcase">goodcase</option><option value="badcase">badcase</option></select><button onClick={() => loadCases().catch((e) => setMessage(e.message))} disabled={!selectedId} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40"><Upload className="h-4 w-4" />刷新</button></div></div><div className="grid gap-4 md:grid-cols-4">{statCards.map(([label, value, Icon]) => <div key={label} className="rounded-xl border border-slate-200 bg-slate-50 p-4"><Icon className="mb-2 h-4 w-4 text-blue-600" /><div className="text-xs text-slate-500">{label}</div><div className="mt-1 text-2xl font-bold">{value}</div></div>)}</div></div><div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="mb-5 flex items-center justify-between"><div><h2 className="text-base font-bold">Case List</h2><p className="text-sm text-slate-500">CSV 字段：case_id, description, ground_truth, source_trace_url, case_category；其中 description 是正确答案，case_category 是 goodcase/badcase 标签。</p></div><FileJson className="h-5 w-5 text-blue-600" /></div><div className="overflow-x-auto rounded-xl border border-slate-200 bg-white"><table className="w-full min-w-[900px] text-left text-sm"><thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-3">case_id</th><th className="px-4 py-3">JSON</th><th className="px-4 py-3">标签</th><th className="px-4 py-3">正确答案</th><th className="px-4 py-3">状态</th><th className="px-4 py-3">说明</th></tr></thead><tbody>{cases.map((item) => <tr key={item.id} className="border-t border-slate-200"><td className="px-4 py-4 font-mono font-semibold">{item.caseId}<span className="ml-2 text-xs text-slate-400">v{item.versionNo}</span></td><td className="px-4 py-4">{item.caseJson ? '有' : '缺失'}</td><td className="px-4 py-4 font-semibold">{item.csvLabel || '-'}</td><td className="px-4 py-4 text-slate-700">{item.csvGroundTruth || '-'}</td><td className="px-4 py-4"><StatusBadge status={item.status} /></td><td className="px-4 py-4 text-slate-500"><div className="flex items-center gap-2"><span>{item.csvGroundTruth || item.csvDescription || '-'}</span>{item.csvSourceTraceUrl && <a href={item.csvSourceTraceUrl} target="_blank" rel="noreferrer"><Link2 className="h-3.5 w-3.5 text-slate-400" /></a>}</div></td></tr>)}</tbody></table>{cases.length === 0 && <div className="p-8 text-center text-sm text-slate-500">暂无 Case，请导入 JSON 或 CSV。</div>}</div></div></section></section></div>{createOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"><div className="w-full max-w-2xl overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10"><div className="border-b border-slate-200 bg-slate-50 px-6 py-5"><div className="flex items-start justify-between gap-4"><div><div className="mb-2 inline-flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-blue-700 ring-1 ring-blue-100"><Database className="h-3.5 w-3.5" />New Dataset</div><h2 className="text-xl font-bold tracking-tight text-slate-950">新建 Dataset</h2><p className="mt-1 text-sm text-slate-500">用于管理一组 JSON cases 和 CSV 正确答案，后续评测 Run 会绑定到 Dataset。</p></div><button type="button" onClick={() => setCreateOpen(false)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-500 hover:text-slate-900">关闭</button></div></div><form onSubmit={createDataset} className="space-y-5 p-6"><label className="block"><span className="text-sm font-bold text-slate-700">Dataset 名称 <b className="text-rose-500">*</b></span><input autoFocus value={newDatasetName} onChange={(e) => setNewDatasetName(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-50" placeholder="例如：数学课 badcase 回归集 2026-08" /></label><label className="block"><span className="text-sm font-bold text-slate-700">描述</span><textarea value={newDatasetDescription} onChange={(e) => setNewDatasetDescription(e.target.value)} className="mt-2 h-24 w-full resize-none rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-50" placeholder="说明这个数据集的来源、用途、覆盖范围..." /></label><label className="block"><span className="text-sm font-bold text-slate-700">标签</span><input value={newDatasetTags} onChange={(e) => setNewDatasetTags(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-50" placeholder="用逗号分隔，例如：数学课,badcase,回归测试" /></label><div className="rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-800"><b>CSV 解析规则：</b>description 列作为正确答案，case_category 列作为 goodcase / badcase 标签。</div><div className="flex justify-end gap-3 border-t border-slate-100 pt-5"><button type="button" onClick={() => setCreateOpen(false)} className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">取消</button><button type="submit" disabled={creatingDataset} className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm disabled:opacity-50">{creatingDataset ? '创建中...' : '创建 Dataset'}</button></div></form></div></div>}{manualOpen && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"><div className="w-full max-w-3xl rounded-2xl bg-white p-5 shadow-xl"><h2 className="text-lg font-bold">手动粘贴 JSON Case</h2><p className="mt-1 text-sm text-slate-500">JSON 中需要包含 case_id 或 caseId 字段。</p><textarea value={manualJson} onChange={(e) => setManualJson(e.target.value)} className="mt-4 h-96 w-full rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-sm text-slate-100" placeholder='{"case_id":"case_001", ...}' /><div className="mt-4 flex justify-end gap-2"><button onClick={() => setManualOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold">取消</button><button onClick={pasteManualJson} className="rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white">保存 JSON</button></div></div></div>}</section></main>;
}
