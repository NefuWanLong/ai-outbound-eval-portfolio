'use client';

import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Database,
  FileJson,
  FolderUp,
  Link2,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Table2,
  Tags,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { AppSidebar } from '@/components/AppSidebar';
import ConfirmDialog from '@/components/ConfirmDialog';
import { cachedGet, invalidateCache } from '@/lib/client-cache';

type Dataset = {
  id: string;
  name: string;
  description: string | null;
  tags: string[];
  totalCases?: number;
  readyCases?: number;
  missingJsonCases?: number;
  missingLabelCases?: number;
  invalidCases?: number;
};

type CaseItem = {
  id: string;
  datasetId: string;
  caseId: string;
  caseJson: unknown;
  csvLabel: string | null;
  csvDescription: string | null;
  csvGroundTruth: string | null;
  csvSourceTraceUrl: string | null;
  status: string;
  testable: boolean;
  versionNo: number;
};

type ImportReport = {
  total?: number;
  success?: number;
  errors?: Array<{ file?: string; caseId?: string; error: string }>;
  skipped?: string[];
  versioned?: string[];
  overwritten?: string[];
  missingJson?: number;
  missingLabel?: number;
  invalidLabel?: number;
} | null;

const statusMeta: Record<string, { label: string; dot: string; badge: string; row: string }> = {
  ready: {
    label: '可测试',
    dot: 'bg-emerald-500',
    badge: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    row: 'bg-emerald-50/30',
  },
  missing_label: {
    label: '缺答案',
    dot: 'bg-amber-500',
    badge: 'border-amber-200 bg-amber-50 text-amber-700',
    row: 'bg-amber-50/30',
  },
  missing_json: {
    label: '缺 JSON',
    dot: 'bg-sky-500',
    badge: 'border-sky-200 bg-sky-50 text-sky-700',
    row: 'bg-sky-50/30',
  },
  invalid_json: {
    label: 'JSON 异常',
    dot: 'bg-rose-500',
    badge: 'border-rose-200 bg-rose-50 text-rose-700',
    row: 'bg-rose-50/30',
  },
  invalid_label: {
    label: '标签异常',
    dot: 'bg-rose-500',
    badge: 'border-rose-200 bg-rose-50 text-rose-700',
    row: 'bg-rose-50/30',
  },
  duplicate_pending: {
    label: '重复待处理',
    dot: 'bg-violet-500',
    badge: 'border-violet-200 bg-violet-50 text-violet-700',
    row: 'bg-violet-50/30',
  },
};

function Sidebar() {
  return <AppSidebar />;
}

function StatusBadge({ status }: { status: string }) {
  const meta = statusMeta[status] ?? {
    label: status,
    dot: 'bg-slate-400',
    badge: 'border-slate-200 bg-slate-50 text-slate-600',
  };

  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold ${meta.badge}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
      {meta.label}
    </span>
  );
}

function LabelBadge({ label }: { label: string | null }) {
  if (!label) return <span className="text-slate-400">-</span>;
  const normalized = label.toLowerCase();
  const cls = normalized === 'goodcase'
    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
    : normalized === 'badcase'
      ? 'border-rose-200 bg-rose-50 text-rose-700'
      : 'border-slate-200 bg-slate-50 text-slate-600';
  return <span className={`inline-flex rounded-md border px-2 py-1 font-mono text-xs font-bold ${cls}`}>{label}</span>;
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
  const [datasetSearch, setDatasetSearch] = useState('');
  const [caseSearch, setCaseSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [labelFilter, setLabelFilter] = useState('');
  const [pageSize, setPageSize] = useState(20);
  const [page, setPage] = useState(1);
  const [datasetPanelOpen, setDatasetPanelOpen] = useState(true);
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
  const [editDatasetOpen, setEditDatasetOpen] = useState(false);
  const [editDatasetName, setEditDatasetName] = useState('');
  const [editDatasetDescription, setEditDatasetDescription] = useState('');
  const [editDatasetTags, setEditDatasetTags] = useState('');
  const [savingDataset, setSavingDataset] = useState(false);
  const [editCaseItem, setEditCaseItem] = useState<CaseItem | null>(null);
  const [editCaseJson, setEditCaseJson] = useState('');
  const [editCaseLabel, setEditCaseLabel] = useState('');
  const [editCaseDescription, setEditCaseDescription] = useState('');
  const [editCaseGroundTruth, setEditCaseGroundTruth] = useState('');
  const [editCaseTraceUrl, setEditCaseTraceUrl] = useState('');
  const [savingCase, setSavingCase] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: React.ReactNode;
    detail?: React.ReactNode;
    confirmText?: string;
    onConfirm: () => Promise<void> | void;
  } | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);

  async function runConfirm() {
    if (!confirmState) return;
    setConfirmLoading(true);
    try {
      await confirmState.onConfirm();
    } finally {
      setConfirmLoading(false);
      setConfirmState(null);
    }
  }
  const jsonInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (folderInputRef.current) folderInputRef.current.setAttribute('webkitdirectory', 'true');
  }, []);

  async function loadDatasets(nextSelectedId?: string, force = false) {
    const res = await cachedGet<{ datasets?: Dataset[]; error?: string }>('/api/datasets', { force });
    const data = res.data;
    if (!res.ok) throw new Error(data?.error || '加载 Dataset 失败');
    const list = data?.datasets || [];
    setDatasets(list);
    const id = nextSelectedId ?? (selectedId || list[0]?.id || '');
    setSelectedId(id);
    if (id) await loadCases(id);
    else setCases([]);
  }

  async function loadCases(datasetId = selectedId) {
    if (!datasetId) return;
    const params = new URLSearchParams();
    params.set('includeJson', '1');
    if (caseSearch) params.set('search', caseSearch);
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
      body: JSON.stringify({ name, description: newDatasetDescription.trim(), tags: newDatasetTags }),
    });
    const data = await res.json();
    setCreatingDataset(false);
    if (!res.ok) { setMessage(data.error || '创建失败'); return; }
    setMessage('Dataset 已创建');
    setCreateOpen(false);
    setNewDatasetName('');
    setNewDatasetDescription('');
    setNewDatasetTags('');
    await loadDatasets(data.dataset.id, true);
  }

  function deleteDataset() {
    if (!selectedId) return;
    setConfirmState({
      title: '删除 Dataset',
      message: <>确认删除数据集 <span className="font-semibold text-slate-900">「{selected?.name || selectedId}」</span>？其下所有 Case 和相关运行记录将一并删除。</>,
      detail: '此操作不可恢复。',
      onConfirm: async () => {
        const res = await fetch(`/api/datasets/${selectedId}`, { method: 'DELETE' });
        setMessage(res.ok ? 'Dataset 已删除' : '删除失败');
        setSelectedId('');
        setCases([]);
        await loadDatasets('', true);
      },
    });
  }

  function openEditDataset() {
    if (!selected) return;
    setEditDatasetName(selected.name);
    setEditDatasetDescription(selected.description || '');
    setEditDatasetTags((selected.tags || []).join(', '));
    setEditDatasetOpen(true);
  }

  async function saveDataset(event?: FormEvent) {
    event?.preventDefault();
    if (!selectedId) return;
    const name = editDatasetName.trim();
    if (!name) { setMessage('请输入 Dataset 名称'); return; }
    setSavingDataset(true);
    const res = await fetch(`/api/datasets/${selectedId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description: editDatasetDescription.trim(), tags: editDatasetTags }),
    });
    const data = await res.json();
    setSavingDataset(false);
    if (!res.ok) { setMessage(data.error || '保存失败'); return; }
    setMessage('Dataset 已更新');
    setEditDatasetOpen(false);
    await loadDatasets(selectedId, true);
  }

  function openEditCase(item: CaseItem) {
    setEditCaseItem(item);
    setEditCaseJson(item.caseJson ? JSON.stringify(item.caseJson, null, 2) : '');
    setEditCaseLabel(item.csvLabel || '');
    setEditCaseDescription(item.csvDescription || '');
    setEditCaseGroundTruth(item.csvGroundTruth || '');
    setEditCaseTraceUrl(item.csvSourceTraceUrl || '');
  }

  async function saveCase(event?: FormEvent) {
    event?.preventDefault();
    if (!editCaseItem || !selectedId) return;
    let parsedJson: unknown = null;
    if (editCaseJson.trim()) {
      try { parsedJson = JSON.parse(editCaseJson); }
      catch { setMessage('Case JSON 解析失败，请检查格式'); return; }
    }
    setSavingCase(true);
    const res = await fetch(`/api/datasets/${selectedId}/cases/${editCaseItem.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        caseJson: parsedJson,
        csvLabel: editCaseLabel.trim(),
        csvDescription: editCaseDescription,
        csvGroundTruth: editCaseGroundTruth,
        csvSourceTraceUrl: editCaseTraceUrl,
      }),
    });
    const data = await res.json();
    setSavingCase(false);
    if (!res.ok) { setMessage(data.error || 'Case 保存失败'); return; }
    setMessage('Case 已更新');
    setEditCaseItem(null);
    await loadCases(selectedId);
    await loadDatasets(selectedId, true);
  }

  function deleteCase(item: CaseItem) {
    if (!selectedId) return;
    setConfirmState({
      title: '删除 Case',
      message: <>确认删除 case <span className="font-mono font-semibold text-slate-900">「{item.caseId}」</span>？</>,
      detail: '此操作不可恢复。',
      onConfirm: async () => {
        const res = await fetch(`/api/datasets/${selectedId}/cases/${item.id}`, { method: 'DELETE' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { setMessage(data.error || 'Case 删除失败'); return; }
        setMessage('Case 已删除');
        await loadCases(selectedId);
        await loadDatasets(selectedId, true);
      },
    });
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
    await loadDatasets(selectedId, true);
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
    await loadDatasets(selectedId, true);
  }

  async function pasteManualJson() {
    if (!selectedId) return;
    let parsed: unknown;
    try { parsed = JSON.parse(manualJson); } catch { setMessage('手动 JSON 解析失败'); return; }
    const res = await fetch(`/api/datasets/${selectedId}/cases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caseJson: parsed, duplicateStrategy }),
    });
    const data = await res.json();
    setMessage(res.ok ? '手动 JSON 已保存' : data.error || '保存失败');
    if (res.ok) { setManualOpen(false); setManualJson(''); await loadDatasets(selectedId, true); }
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
  }

  const selected = datasets.find((item) => item.id === selectedId);
  const filteredDatasets = useMemo(() => datasets.filter((item) => (
    `${item.name} ${item.description || ''} ${(item.tags || []).join(' ')}`.toLowerCase().includes(datasetSearch.toLowerCase())
  )), [datasets, datasetSearch]);

  const statCards = [
    { label: '总 case', value: selected?.totalCases || 0, Icon: Tags, tone: 'slate' },
    { label: '可测试', value: selected?.readyCases || 0, Icon: CheckCircle2, tone: 'emerald' },
    { label: '缺答案', value: selected?.missingLabelCases || 0, Icon: AlertTriangle, tone: 'amber' },
    { label: '缺 JSON', value: selected?.missingJsonCases || 0, Icon: XCircle, tone: 'sky' },
  ];

  const totalPages = Math.max(1, Math.ceil(cases.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pagedCases = useMemo(
    () => cases.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [cases, currentPage, pageSize]
  );

  // 数据集切换、筛选、每页条数变化时回到第 1 页
  useEffect(() => { setPage(1); }, [selectedId, statusFilter, labelFilter, caseSearch, pageSize, cases.length]);

  return (
    <main className="flex min-h-screen bg-slate-100 text-slate-950">
      <Sidebar />
      <section className="min-w-0 flex-1">
        <header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <h1 className="flex items-center gap-2 text-xl font-black text-slate-900">
                <Database className="h-5 w-5 text-blue-600" /> Dataset 管理
              </h1>
            </div>
            <div className="flex flex-wrap gap-2">
              <a href="/workbench" className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm">返回工作台</a>
              <a href={selectedId ? `/runs?datasetId=${selectedId}` : '/runs'} className={`inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm ${!selectedId ? 'pointer-events-none opacity-40' : 'hover:bg-slate-50'}`}>
                <BarChart3 className="h-4 w-4" />查看运行结果
              </a>
              <button onClick={() => setCreateOpen(true)} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-blue-700">
                <Plus className="h-4 w-4" />新建 Dataset
              </button>
            </div>
          </div>
        </header>

        <div className="px-5 py-5 md:px-8">
          {message && (
            <div className="mb-4 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm font-semibold text-blue-800">
              {message}
            </div>
          )}

          <section className={`grid gap-5 ${datasetPanelOpen ? 'xl:grid-cols-[280px_minmax(0,1fr)]' : 'xl:grid-cols-[52px_minmax(0,1fr)]'}`}>
            {!datasetPanelOpen ? (
              <aside className="hidden rounded-2xl border border-slate-200 bg-white p-2 shadow-sm xl:flex xl:flex-col xl:items-center">
                <button
                  onClick={() => setDatasetPanelOpen(true)}
                  title="展开 Dataset 列表"
                  className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-900"
                >
                  <PanelLeftOpen className="h-5 w-5" />
                </button>
                <div className="mt-2 flex flex-col items-center gap-1 [writing-mode:vertical-rl]">
                  <span className="text-xs font-semibold tracking-wide text-slate-500">Dataset 列表</span>
                  <span className="rounded-full bg-slate-100 px-1.5 py-1 text-[11px] font-semibold text-slate-500">{datasets.length}</span>
                </div>
              </aside>
            ) : (
            <aside className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-sm font-bold text-slate-900">Dataset 列表</span>
                <button
                  onClick={() => setDatasetPanelOpen(false)}
                  title="收起 Dataset 列表"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                >
                  <PanelLeftClose className="h-4 w-4" />
                </button>
              </div>
              <form onSubmit={handleSearchSubmit} className="mb-4 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500">
                <Search className="h-4 w-4" />
                <input value={datasetSearch} onChange={(e) => setDatasetSearch(e.target.value)} className="w-full bg-transparent outline-none" placeholder="搜索 Dataset" />
              </form>

              <div className="space-y-3">
                {filteredDatasets.map((dataset) => {
                  const isSelected = dataset.id === selectedId;
                  return (
                    <button
                      key={dataset.id}
                      onClick={() => setSelectedId(dataset.id)}
                      className={`w-full rounded-2xl border p-4 text-left transition ${isSelected ? 'border-blue-300 bg-blue-50 shadow-sm' : 'border-slate-200 bg-white hover:border-blue-200 hover:bg-slate-50'}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h2 className="truncate font-bold text-slate-950">{dataset.name}</h2>
                          <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-500">{dataset.description || '暂无描述'}</p>
                        </div>
                        {isSelected ? <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-500" /> : <Database className="h-5 w-5 shrink-0 text-slate-300" />}
                      </div>
                      {dataset.tags?.length ? (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                          {dataset.tags.slice(0, 3).map((tag) => <span key={tag} className="rounded-md bg-white px-2 py-1 text-[11px] font-semibold text-slate-500 ring-1 ring-slate-200">{tag}</span>)}
                        </div>
                      ) : null}
                      <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
                        <div className="flex items-baseline gap-1.5">
                          <span className="text-lg font-bold leading-none text-slate-950">{dataset.totalCases || 0}</span>
                          <span className="text-[11px] text-slate-400">个 Case</span>
                        </div>
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />可测 {dataset.readyCases || 0}
                          </span>
                          {dataset.missingJsonCases ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-700">
                              <span className="h-1.5 w-1.5 rounded-full bg-sky-500" />缺 JSON {dataset.missingJsonCases}
                            </span>
                          ) : null}
                          {dataset.missingLabelCases ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">
                              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />缺答案 {dataset.missingLabelCases}
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
              {datasets.length === 0 && <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">暂无 Dataset，请先新建。</div>}
            </aside>
            )}

            <section className="min-w-0 space-y-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="truncate text-lg font-bold">{selected?.name || '请选择或新建 Dataset'}</h2>
                      {selectedId ? <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">{selected?.totalCases || 0} 个 Case</span> : null}
                    </div>
                    <p className="mt-1 text-sm text-slate-500">CSV 规则：description 是正确答案，case_category 是 goodcase / badcase 标签。</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select value={duplicateStrategy} onChange={(e) => setDuplicateStrategy(e.target.value as 'overwrite' | 'skip' | 'version')} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-700">
                      <option value="overwrite">重复时覆盖</option>
                      <option value="skip">重复时跳过</option>
                      <option value="version">重复时新版本</option>
                    </select>
                    <button onClick={openEditDataset} disabled={!selectedId} title="编辑 Dataset" className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40">
                      <Pencil className="h-4 w-4" />编辑
                    </button>
                    <button onClick={deleteDataset} disabled={!selectedId} title="删除 Dataset" className="rounded-xl border border-rose-200 bg-white px-3 py-2 text-rose-700 hover:bg-rose-50 disabled:opacity-40">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="grid gap-3 md:grid-cols-4">
                  {[
                    { Icon: FileJson, title: '上传 JSON', desc: '一个文件 = 一个 case', onClick: () => jsonInputRef.current?.click() },
                    { Icon: FolderUp, title: '上传 JSON 文件夹', desc: '批量扫描 .json', onClick: () => folderInputRef.current?.click() },
                    { Icon: Table2, title: '上传 CSV 答案', desc: 'description / case_category', onClick: () => csvInputRef.current?.click() },
                    { Icon: ClipboardPaste, title: '手动粘贴 JSON', desc: '快速添加单 case', onClick: () => setManualOpen(true) },
                  ].map(({ Icon, title, desc, onClick }) => (
                    <button key={title} disabled={!selectedId} onClick={onClick} className="group flex flex-col rounded-xl border border-slate-200 bg-slate-50 p-4 text-left transition hover:border-blue-300 hover:bg-blue-50 hover:shadow-sm disabled:opacity-40">
                      <span className="mb-3 inline-flex h-9 w-9 items-center justify-center rounded-lg bg-blue-100 text-blue-700 transition group-hover:bg-blue-600 group-hover:text-white">
                        <Icon className="h-5 w-5" />
                      </span>
                      <div className="font-bold">{title}</div>
                      <p className="mt-1 text-xs leading-5 text-slate-500">{desc}</p>
                    </button>
                  ))}
                </div>

                <input ref={jsonInputRef} type="file" accept=".json,application/json" multiple className="hidden" onChange={(e: ChangeEvent<HTMLInputElement>) => uploadJson(e.target.files)} />
                <input ref={folderInputRef} type="file" accept=".json,application/json" multiple className="hidden" onChange={(e: ChangeEvent<HTMLInputElement>) => uploadJson(e.target.files)} />
                <input ref={csvInputRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e: ChangeEvent<HTMLInputElement>) => uploadCsv(e.target.files)} />

                {report && (
                  <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
                    <div className="font-bold text-slate-900">最近导入报告：{formatReport(report)}</div>
                    {report.errors?.length ? (
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-rose-700">
                        {report.errors.slice(0, 5).map((err, index) => <li key={index}>{err.file || err.caseId || 'unknown'}：{err.error}</li>)}
                      </ul>
                    ) : null}
                  </div>
                )}
              </div>

              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex flex-col gap-4 border-b border-slate-100 p-5 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <h2 className="text-base font-bold">Case List</h2>
                    <p className="mt-1 text-sm text-slate-500">每行合并展示 JSON case、正确答案标签、描述和可测试状态。缺 JSON 或答案的 case 会保留但不可测试。</p>
                  </div>
                  <div className="grid shrink-0 grid-cols-2 gap-2 sm:grid-cols-4">
                    {statCards.map(({ label, value, Icon, tone }) => {
                      const toneText: Record<string, string> = {
                        slate: 'text-slate-500',
                        emerald: 'text-emerald-600',
                        amber: 'text-amber-600',
                        sky: 'text-sky-600',
                      };
                      return (
                        <div key={label} className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                          <Icon className={`h-4 w-4 shrink-0 ${toneText[tone] || 'text-slate-500'}`} />
                          <div className="min-w-0">
                            <div className="text-lg font-bold leading-none text-slate-950">{value}</div>
                            <div className="mt-1 truncate text-[11px] text-slate-500">{label}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-3">
                  <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500">
                    <Search className="h-4 w-4" />
                    <input value={caseSearch} onChange={(e) => setCaseSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') loadCases().catch((err) => setMessage(err.message)); }} className="w-full bg-transparent outline-none" placeholder="搜索 case_id / 正确答案" />
                  </div>
                  <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-700">
                    <option value="">全部状态</option>
                    {Object.entries(statusMeta).map(([value, meta]) => <option key={value} value={value}>{meta.label}</option>)}
                  </select>
                  <select value={labelFilter} onChange={(e) => setLabelFilter(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-700">
                    <option value="">全部标签</option>
                    <option value="goodcase">goodcase</option>
                    <option value="badcase">badcase</option>
                  </select>
                  <button onClick={() => loadCases().catch((e) => setMessage(e.message))} disabled={!selectedId} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-40">
                    <RefreshCw className="h-4 w-4" />刷新
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[920px] text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="px-3 py-3">case_id</th>
                        <th className="px-3 py-3">数据完整性</th>
                        <th className="px-3 py-3">正确答案标签</th>
                        <th className="px-3 py-3">描述</th>
                        <th className="px-3 py-3">状态</th>
                        <th className="px-3 py-3">期望回复 / Trace</th>
                        <th className="sticky right-0 z-10 bg-slate-50 px-3 py-3 text-right shadow-[-8px_0_8px_-6px_rgba(15,23,42,0.1)]">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedCases.map((item) => {
                        const meta = statusMeta[item.status];
                        return (
                          <tr key={item.id} className={`border-t border-slate-200 ${meta?.row || 'bg-white'}`}>
                            <td className="px-3 py-4 align-top">
                              <div className="font-mono font-semibold text-slate-950">{item.caseId}</div>
                              <div className="mt-1 text-xs text-slate-400">version {item.versionNo}</div>
                            </td>
                            <td className="px-3 py-4 align-top">
                              <div className="flex flex-wrap gap-1.5">
                                <span className={`rounded-md border px-2 py-1 text-xs font-semibold ${item.caseJson ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-50 text-slate-400'}`}>JSON {item.caseJson ? '已导入' : '缺失'}</span>
                                <span className={`rounded-md border px-2 py-1 text-xs font-semibold ${item.csvLabel ? 'border-blue-200 bg-blue-50 text-blue-700' : 'border-amber-200 bg-amber-50 text-amber-700'}`}>答案 {item.csvLabel ? '已匹配' : '缺失'}</span>
                              </div>
                            </td>
                            <td className="px-3 py-4 align-top"><LabelBadge label={item.csvLabel} /></td>
                            <td className="w-[260px] min-w-[180px] px-3 py-4 align-top text-slate-700">
                              <div className="line-clamp-3 leading-6">{item.csvDescription || '-'}</div>
                            </td>
                            <td className="px-3 py-4 align-top"><StatusBadge status={item.status} /></td>
                            <td className="w-[240px] min-w-[180px] px-3 py-4 align-top text-slate-500">
                              <div className="flex items-start gap-2">
                                <span className="line-clamp-3 leading-6">{item.csvGroundTruth || '-'}</span>
                                {item.csvSourceTraceUrl && <a href={item.csvSourceTraceUrl} target="_blank" rel="noreferrer" className="mt-1 shrink-0"><Link2 className="h-3.5 w-3.5 text-slate-400" /></a>}
                              </div>
                            </td>
                            <td className="sticky right-0 z-10 bg-inherit px-3 py-4 align-top shadow-[-8px_0_8px_-6px_rgba(15,23,42,0.08)]">
                              <div className="flex items-center justify-end gap-1.5">
                                <button onClick={() => openEditCase(item)} title="编辑 case" className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700">
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button onClick={() => deleteCase(item)} title="删除 case" className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700">
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {cases.length === 0 && <div className="p-8 text-center text-sm text-slate-500">暂无 Case，请导入 JSON 或 CSV。</div>}
                </div>

                {cases.length > 0 && (
                  <div className="flex flex-col gap-3 border-t border-slate-100 px-5 py-3 text-sm text-slate-600 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-500">每页</span>
                      <select
                        value={pageSize}
                        onChange={(e) => setPageSize(Number(e.target.value))}
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm font-bold text-slate-700"
                      >
                        <option value={20}>20</option>
                        <option value={50}>50</option>
                        <option value={100}>100</option>
                      </select>
                      <span className="text-slate-500">条 · 共 {cases.length} 条</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        disabled={currentPage <= 1}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                      >
                        上一页
                      </button>
                      <span className="min-w-[72px] text-center font-bold text-slate-700">{currentPage} / {totalPages}</span>
                      <button
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        disabled={currentPage >= totalPages}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                      >
                        下一页
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          </section>
        </div>

        {createOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
            <div className="w-full max-w-2xl overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10">
              <div className="border-b border-slate-200 bg-slate-50 px-6 py-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-blue-700 ring-1 ring-blue-100"><Database className="h-3.5 w-3.5" />New Dataset</div>
                    <h2 className="text-xl font-bold tracking-tight text-slate-950">新建 Dataset</h2>
                    <p className="mt-1 text-sm text-slate-500">用于管理一组 JSON cases 和 CSV 正确答案，后续评测 Run 会绑定到 Dataset。</p>
                  </div>
                  <button type="button" onClick={() => setCreateOpen(false)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-500 hover:text-slate-900">关闭</button>
                </div>
              </div>
              <form onSubmit={createDataset} className="space-y-5 p-6">
                <label className="block"><span className="text-sm font-bold text-slate-700">Dataset 名称 <b className="text-rose-500">*</b></span><input autoFocus value={newDatasetName} onChange={(e) => setNewDatasetName(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-50" placeholder="例如：数学课 badcase 回归集 2026-08" /></label>
                <label className="block"><span className="text-sm font-bold text-slate-700">描述</span><textarea value={newDatasetDescription} onChange={(e) => setNewDatasetDescription(e.target.value)} className="mt-2 h-24 w-full resize-none rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-50" placeholder="说明这个数据集的来源、用途、覆盖范围..." /></label>
                <label className="block"><span className="text-sm font-bold text-slate-700">标签</span><input value={newDatasetTags} onChange={(e) => setNewDatasetTags(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-50" placeholder="用逗号分隔，例如：数学课,badcase,回归测试" /></label>
                <div className="rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-800"><b>CSV 解析规则：</b>description 列作为正确答案，case_category 列作为 goodcase / badcase 标签。</div>
                <div className="flex justify-end gap-3 border-t border-slate-100 pt-5"><button type="button" onClick={() => setCreateOpen(false)} className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">取消</button><button type="submit" disabled={creatingDataset} className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm disabled:opacity-50">{creatingDataset ? '创建中...' : '创建 Dataset'}</button></div>
              </form>
            </div>
          </div>
        )}

        {manualOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
            <div className="w-full max-w-3xl rounded-2xl bg-white p-5 shadow-xl">
              <h2 className="text-lg font-bold">手动粘贴 JSON Case</h2>
              <p className="mt-1 text-sm text-slate-500">JSON 中需要包含 case_id 或 caseId 字段。</p>
              <textarea value={manualJson} onChange={(e) => setManualJson(e.target.value)} className="mt-4 h-96 w-full rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-sm text-slate-100" placeholder='{"case_id":"case_001", ...}' />
              <div className="mt-4 flex justify-end gap-2"><button onClick={() => setManualOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold">取消</button><button onClick={pasteManualJson} className="rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white">保存 JSON</button></div>
            </div>
          </div>
        )}

        {editDatasetOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
            <div className="w-full max-w-2xl overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10">
              <div className="border-b border-slate-200 bg-slate-50 px-6 py-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-blue-700 ring-1 ring-blue-100"><Pencil className="h-3.5 w-3.5" />Edit Dataset</div>
                    <h2 className="text-xl font-bold tracking-tight text-slate-950">编辑 Dataset</h2>
                    <p className="mt-1 text-sm text-slate-500">修改名称、描述和标签，不影响已导入的 case。</p>
                  </div>
                  <button type="button" onClick={() => setEditDatasetOpen(false)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-500 hover:text-slate-900">关闭</button>
                </div>
              </div>
              <form onSubmit={saveDataset} className="space-y-5 p-6">
                <label className="block"><span className="text-sm font-bold text-slate-700">Dataset 名称 <b className="text-rose-500">*</b></span><input autoFocus value={editDatasetName} onChange={(e) => setEditDatasetName(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-50" /></label>
                <label className="block"><span className="text-sm font-bold text-slate-700">描述</span><textarea value={editDatasetDescription} onChange={(e) => setEditDatasetDescription(e.target.value)} className="mt-2 h-24 w-full resize-none rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-50" /></label>
                <label className="block"><span className="text-sm font-bold text-slate-700">标签</span><input value={editDatasetTags} onChange={(e) => setEditDatasetTags(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-50" placeholder="用逗号分隔" /></label>
                <div className="flex justify-end gap-3 border-t border-slate-100 pt-5"><button type="button" onClick={() => setEditDatasetOpen(false)} className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">取消</button><button type="submit" disabled={savingDataset} className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm disabled:opacity-50">{savingDataset ? '保存中...' : '保存修改'}</button></div>
              </form>
            </div>
          </div>
        )}

        {editCaseItem && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
            <form onSubmit={saveCase} className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10">
              <div className="border-b border-slate-200 bg-slate-50 px-6 py-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="mb-1 inline-flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-blue-700 ring-1 ring-blue-100"><Pencil className="h-3.5 w-3.5" />Edit Case</div>
                    <h2 className="truncate text-xl font-bold tracking-tight text-slate-950">编辑 Case <span className="font-mono text-blue-700">{editCaseItem.caseId}</span></h2>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <button type="button" onClick={() => setEditCaseItem(null)} className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:text-slate-900">取消</button>
                    <button type="submit" disabled={savingCase} className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm disabled:opacity-50">{savingCase ? '保存中...' : '保存修改'}</button>
                  </div>
                </div>
              </div>
              <div className="flex-1 space-y-4 overflow-y-auto p-6">
                <p className="text-sm text-slate-500">标签（goodcase / badcase）即正确答案，修改后立即重新计算可测试状态。</p>
                <div className="grid gap-4 md:grid-cols-2">
                  <label className="block"><span className="text-sm font-bold text-slate-700">正确答案标签（goodcase / badcase）</span>
                    <select value={editCaseLabel} onChange={(e) => setEditCaseLabel(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-700 outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-50">
                      <option value="">（未设置）</option>
                      <option value="goodcase">goodcase</option>
                      <option value="badcase">badcase</option>
                    </select>
                  </label>
                  <label className="block"><span className="text-sm font-bold text-slate-700">Source Trace URL</span><input value={editCaseTraceUrl} onChange={(e) => setEditCaseTraceUrl(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-50" placeholder="https://..." /></label>
                </div>
                <label className="block"><span className="text-sm font-bold text-slate-700">描述（description）</span><textarea value={editCaseDescription} onChange={(e) => setEditCaseDescription(e.target.value)} className="mt-2 h-20 w-full resize-none rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-50" /></label>
                <label className="block"><span className="text-sm font-bold text-slate-700">期望回复（ground_truth）</span><textarea value={editCaseGroundTruth} onChange={(e) => setEditCaseGroundTruth(e.target.value)} className="mt-2 h-20 w-full resize-none rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-50" /></label>
                <label className="block"><span className="text-sm font-bold text-slate-700">Case JSON</span><textarea value={editCaseJson} onChange={(e) => setEditCaseJson(e.target.value)} className="mt-2 h-64 w-full resize-none rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-5 text-slate-900 outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-50" placeholder='{"case_id":"case_001", ...}' /></label>
              </div>
            </form>
          </div>
        )}
        <ConfirmDialog
          open={!!confirmState}
          title={confirmState?.title}
          message={confirmState?.message}
          detail={confirmState?.detail}
          confirmText={confirmState?.confirmText}
          loading={confirmLoading}
          onConfirm={runConfirm}
          onCancel={() => { if (!confirmLoading) setConfirmState(null); }}
        />
      </section>
    </main>
  );
}
