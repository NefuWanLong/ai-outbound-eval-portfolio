'use client';

import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Database,
  FileText,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Tags,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { AppSidebar } from '@/components/AppSidebar';
import ConfirmDialog from '@/components/ConfirmDialog';
import { Select } from '@/components/Select';
import { cachedGet, invalidateCache } from '@/lib/client-cache';
import { serializeYamlSample } from '@/lib/case-utils';
import { downloadCaseIdsCsv } from '@/lib/download-case-ids';

// 下拉选项常量（统一 Select 组件用）
const DUPLICATE_STRATEGY_OPTIONS = [
  { value: 'overwrite', label: '重复时覆盖' },
  { value: 'skip', label: '重复时跳过' },
  { value: 'version', label: '重复时新版本' },
];
const SEVERITY_OPTIONS = [
  { value: '', label: '全部严重度' },
  { value: '高', label: '高' },
  { value: '中', label: '中' },
  { value: '低', label: '低' },
];
const EDIT_SEVERITY_OPTIONS = [
  { value: '', label: '（未设置）' },
  { value: '高', label: '高' },
  { value: '中', label: '中' },
  { value: '低', label: '低' },
];
const PAGE_SIZES = [20, 50, 100];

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
  sampleId: string;
  messages?: Array<{ role: string; content: string }>;
  targetTurn?: { turn?: number; role?: string; original_text?: string; user_prompt?: string; note?: string };
  problemTypes: string[];
  severity: string | null;
  labelComment: string | null;
  expectedBehavior: string | null;
  contextMode: string | null;
  meta?: Record<string, unknown>;
  sessionId: string | null;
  annotator: string | null;
  reviewStatus: string | null;
  status: string;
  testable: boolean;
  versionNo: number;
};

type ProblemTypeDict = {
  id: string;
  code: string;
  name: string;
  display: string;
  sortOrder: number;
  enabled: boolean;
};

type YamlImportReport = {
  total?: number;
  successCount?: number;
  errorCount?: number;
  parseErrors?: string[];
  results?: Array<{ sampleId: string; action: string; error?: string }>;
} | null;

const statusMeta: Record<string, { label: string; dot: string; badge: string }> = {
  ready: { label: '可测试', dot: 'bg-emerald-500', badge: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  missing_json: { label: '缺数据', dot: 'bg-sky-500', badge: 'border-sky-200 bg-sky-50 text-sky-700' },
  missing_label: { label: '缺标签', dot: 'bg-amber-500', badge: 'border-amber-200 bg-amber-50 text-amber-700' },
  invalid_json: { label: '数据异常', dot: 'bg-rose-500', badge: 'border-rose-200 bg-rose-50 text-rose-700' },
  invalid_label: { label: '标签异常', dot: 'bg-rose-500', badge: 'border-rose-200 bg-rose-50 text-rose-700' },
  duplicate_pending: { label: '重复待处理', dot: 'bg-violet-500', badge: 'border-violet-200 bg-violet-50 text-violet-700' },
};

const severityMeta: Record<string, { label: string; cls: string }> = {
  '高': { label: '高', cls: 'border-rose-200 bg-rose-50 text-rose-700' },
  '中': { label: '中', cls: 'border-amber-200 bg-amber-50 text-amber-700' },
  '低': { label: '低', cls: 'border-sky-200 bg-sky-50 text-sky-700' },
};

function StatusBadge({ status }: { status: string }) {
  const meta = statusMeta[status] ?? { label: status, dot: 'bg-slate-400', badge: 'border-slate-200 bg-slate-50 text-slate-600' };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-semibold ${meta.badge}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
      {meta.label}
    </span>
  );
}

function SeverityBadge({ severity }: { severity: string | null }) {
  if (!severity) return <span className="text-slate-400">-</span>;
  const meta = severityMeta[severity] ?? { label: severity, cls: 'border-slate-200 bg-slate-50 text-slate-600' };
  return <span className={`inline-flex rounded-md border px-2 py-1 text-xs font-bold ${meta.cls}`}>{meta.label}</span>;
}

function ProblemTypeTags({ types }: { types: string[] }) {
  if (!types?.length) return <span className="text-slate-400">-</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {types.slice(0, 2).map((t, i) => (
        <span key={i} className="inline-flex rounded-md border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[11px] font-semibold text-violet-700">{t}</span>
      ))}
      {types.length > 2 && <span className="text-[11px] text-slate-400">+{types.length - 2}</span>}
    </div>
  );
}

function ReviewBadge({ review }: { review: string | null }) {
  if (!review) return <span className="text-slate-400">-</span>;
  const cls = review === 'approved' ? 'border-emerald-200 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-slate-50 text-slate-600';
  return <span className={`inline-flex rounded-md border px-2 py-1 text-xs font-semibold ${cls}`}>{review}</span>;
}

function CopyButton({ text, label = '复制', className = '' }: { text: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <button
      type="button"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleCopy(); }}
      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold transition-colors ${copied ? 'border-emerald-300 bg-emerald-50 text-emerald-700' : 'border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700'} ${className}`}
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? '已复制' : label}
    </button>
  );
}

function buildCaseYaml(item: CaseItem) {
  return serializeYamlSample({
    sample_id: item.sampleId,
    messages: (item.messages || []).map((m) => ({
      role: (String(m.role || 'user').toLowerCase() as 'user' | 'assistant' | 'system') || 'user',
      content: String(m.content ?? ''),
    })),
    target_turn: {
      turn: Number(item.targetTurn?.turn || 0),
      role: String(item.targetTurn?.role || 'assistant'),
      original_text: String(item.targetTurn?.original_text ?? ''),
      user_prompt: String(item.targetTurn?.user_prompt ?? ''),
      note: String(item.targetTurn?.note ?? ''),
    },
    label: {
      problem_types: item.problemTypes || [],
      severity: item.severity || null,
      comment: item.labelComment || '',
      expected_behavior: item.expectedBehavior || '',
    },
    context_range: { mode: item.contextMode || 'full' },
    meta: item.meta || {},
  });
}

export default function DatasetsPage() {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [cases, setCases] = useState<CaseItem[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [datasetSearch, setDatasetSearch] = useState('');
  const [caseSearch, setCaseSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [severityFilter, setSeverityFilter] = useState('');
  const [problemTypeFilter, setProblemTypeFilter] = useState('');
  const [pageSize, setPageSize] = useState(20);
  const [page, setPage] = useState(1);
  const [datasetPanelOpen, setDatasetPanelOpen] = useState(true);
  const [message, setMessage] = useState('');
  const [report, setReport] = useState<YamlImportReport>(null);
  const [duplicateStrategy, setDuplicateStrategy] = useState<'overwrite' | 'skip' | 'version'>('overwrite');
  const [yamlTextOpen, setYamlTextOpen] = useState(false);
  const [yamlText, setYamlText] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [newDatasetName, setNewDatasetName] = useState('');
  const [newDatasetDescription, setNewDatasetDescription] = useState('');
  const [newDatasetTags, setNewDatasetTags] = useState('');
  const [creatingDataset, setCreatingDataset] = useState(false);
  const [editDatasetOpen, setEditDatasetOpen] = useState(false);
  const [editDatasetName, setEditDatasetName] = useState('');
  const [editDatasetDescription, setEditDatasetDescription] = useState('');
  const [editDatasetTags, setEditDatasetTags] = useState('');
  const [savingDataset, setSavingDataset] = useState(false);
  const [editCaseItem, setEditCaseItem] = useState<CaseItem | null>(null);
  const [editSampleId, setEditSampleId] = useState('');
  const [editProblemTypes, setEditProblemTypes] = useState<string[]>([]);
  const [editSeverity, setEditSeverity] = useState('');
  const [editLabelComment, setEditLabelComment] = useState('');
  const [editExpectedBehavior, setEditExpectedBehavior] = useState('');
  const [editMessagesJson, setEditMessagesJson] = useState('');
  const [editTargetTurnJson, setEditTargetTurnJson] = useState('');
  const [savingCase, setSavingCase] = useState(false);
  const [problemTypesDict, setProblemTypesDict] = useState<ProblemTypeDict[]>([]);
  /** 当前数据集内 case 实际出现的问题类型 → 数量（筛选下拉以此为准，字典可能滞后于标注数据） */
  const [problemTypeCounts, setProblemTypeCounts] = useState<Record<string, number>>({});
  const [detailCase, setDetailCase] = useState<CaseItem | null>(null);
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
    try { await confirmState.onConfirm(); } finally { setConfirmLoading(false); setConfirmState(null); }
  }
  const yamlInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch('/api/problem-types').then((r) => r.json()).then((d) => setProblemTypesDict(d.problemTypes || [])).catch(() => {});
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
    if (caseSearch) params.set('search', caseSearch);
    if (statusFilter) params.set('status', statusFilter);
    if (severityFilter) params.set('severity', severityFilter);
    if (problemTypeFilter) params.set('problemType', problemTypeFilter);
    const res = await fetch(`/api/datasets/${datasetId}/cases?${params.toString()}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '加载 Case List 失败');
    setCases(data.cases || []);
    // 问题类型去重全集 + 数量（后端基于该数据集全部 case 统计，不受当前筛选影响）→ 供筛选下拉使用
    setProblemTypeCounts((data.problemTypeCounts || {}) as Record<string, number>);
  }

  useEffect(() => { loadDatasets().catch((e) => setMessage(e.message)); }, []);
  useEffect(() => { if (selectedId) loadCases().catch((e) => setMessage(e.message)); }, [selectedId, statusFilter, severityFilter, problemTypeFilter]);

  // 问题类型筛选下拉：以当前数据集 case 实际出现的问题类型去重全集为准（带数量），
  // 字典可能滞后于标注数据（case 里存在字典外的自由文本类型，如「模型幻觉」），
  // 只按字典渲染会漏掉这部分 case 导致筛不出来。
  // 排序：字典内的按 sortOrder，字典外的追加在后面（label 加「未入字典」提示）。
  const problemTypeFilterOptions = useMemo(() => {
    const dictOrder = new Map(problemTypesDict.map((pt) => [pt.display, pt.sortOrder]));
    const entries = Object.entries(problemTypeCounts);
    const inDict = entries
      .filter(([t]) => dictOrder.has(t))
      .sort((a, b) => (dictOrder.get(a[0]) ?? 0) - (dictOrder.get(b[0]) ?? 0));
    const extra = entries
      .filter(([t]) => !dictOrder.has(t))
      .sort((a, b) => a[0].localeCompare(b[0], 'zh'));
    const toOption = ([t, n]: [string, number]) => ({ value: t, label: `${t}（${n}）` });
    return [
      { value: '', label: '全部问题类型' },
      ...inDict.map(toOption),
      ...extra.map(([t, n]) => ({ value: t, label: `${t}（${n}·未入字典）` })),
    ];
  }, [problemTypesDict, problemTypeCounts]);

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
    setNewDatasetName(''); setNewDatasetDescription(''); setNewDatasetTags('');
    await loadDatasets(data.dataset.id, true);
  }

  function deleteDataset() {
    if (!selectedId) return;
    setConfirmState({
      title: '删除 Dataset',
      message: <>确认删除数据集 <span className="font-semibold text-slate-900">「{selected?.name || selectedId}」</span>？其下所有 Case 将一并删除。</>,
      detail: '此操作不可恢复。',
      onConfirm: async () => {
        const res = await fetch(`/api/datasets/${selectedId}`, { method: 'DELETE' });
        setMessage(res.ok ? 'Dataset 已删除' : '删除失败');
        setSelectedId(''); setCases([]);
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

  async function viewCaseDetail(item: CaseItem) {
    // fetch full detail
    const res = await fetch(`/api/datasets/${selectedId}/cases?includeDetail=1&search=${item.sampleId}`);
    const data = await res.json();
    const full = (data.cases || []).find((c: CaseItem) => c.id === item.id) || item;
    setDetailCase(full);
  }

  async function openEditCase(item: CaseItem) {
    // 列表接口默认不返回 messages/targetTurn（瘦身），编辑前先拉完整数据，
    // 否则表单里是 [] / {}，直接保存会把真实对话数据覆盖成空。
    let full = item;
    try {
      const res = await fetch(`/api/datasets/${selectedId}/cases?includeDetail=1&search=${encodeURIComponent(item.sampleId)}`);
      const data = await res.json();
      full = (data.cases || []).find((c: CaseItem) => c.id === item.id) || item;
    } catch {
      // 拉取失败时退回列表数据（可能为空），不阻塞弹窗打开
    }
    setEditCaseItem(full);
    setEditSampleId(full.sampleId);
    setEditProblemTypes(full.problemTypes || []);
    setEditSeverity(full.severity || '');
    setEditLabelComment(full.labelComment || '');
    setEditExpectedBehavior(full.expectedBehavior || '');
    setEditMessagesJson(full.messages ? JSON.stringify(full.messages, null, 2) : '[]');
    setEditTargetTurnJson(full.targetTurn ? JSON.stringify(full.targetTurn, null, 2) : '{}');
  }

  async function saveCase(event?: FormEvent) {
    event?.preventDefault();
    if (!editCaseItem || !selectedId) return;
    let parsedMessages: unknown = [];
    let parsedTargetTurn: unknown = {};
    try { parsedMessages = JSON.parse(editMessagesJson || '[]'); } catch { setMessage('messages JSON 解析失败'); return; }
    try { parsedTargetTurn = JSON.parse(editTargetTurnJson || '{}'); } catch { setMessage('target_turn JSON 解析失败'); return; }
    setSavingCase(true);
    const res = await fetch(`/api/datasets/${selectedId}/cases/${editCaseItem.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sampleId: editSampleId,
        messages: parsedMessages,
        targetTurn: parsedTargetTurn,
        problemTypes: editProblemTypes,
        severity: editSeverity,
        labelComment: editLabelComment,
        expectedBehavior: editExpectedBehavior,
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
      message: <>确认删除 case <span className="font-mono font-semibold text-slate-900">「{item.sampleId}」</span>？</>,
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

  async function uploadYaml(files: FileList | null) {
    if (!selectedId || !files?.[0]) return;
    const form = new FormData();
    form.append('file', files[0]);
    form.append('duplicateStrategy', duplicateStrategy);
    setMessage('YAML 导入中...');
    const res = await fetch(`/api/datasets/${selectedId}/import-yaml`, { method: 'POST', body: form });
    const data = await res.json();
    setReport(data || null);
    setMessage(res.ok ? `YAML 导入完成：成功 ${data.successCount} / 总 ${data.total}` : data.error || 'YAML 导入失败');
    await loadDatasets(selectedId, true);
  }

  async function importYamlText() {
    if (!selectedId || !yamlText.trim()) return;
    setMessage('YAML 导入中...');
    const res = await fetch(`/api/datasets/${selectedId}/import-yaml`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ yamlText, duplicateStrategy }),
    });
    const data = await res.json();
    setReport(data || null);
    if (res.ok) {
      setMessage(`YAML 导入完成：成功 ${data.successCount} / 总 ${data.total}`);
      setYamlTextOpen(false);
      setYamlText('');
      await loadDatasets(selectedId, true);
    } else {
      setMessage(data.error || 'YAML 导入失败');
    }
  }

  function handleSearchSubmit(e: React.FormEvent) { e.preventDefault(); }

  const selected = datasets.find((item) => item.id === selectedId);
  const filteredDatasets = useMemo(() => datasets.filter((item) => (
    `${item.name} ${item.description || ''} ${(item.tags || []).join(' ')}`.toLowerCase().includes(datasetSearch.toLowerCase())
  )), [datasets, datasetSearch]);

  const statCards = [
    { label: '总 case', value: selected?.totalCases || 0, Icon: Tags, tone: 'slate' },
    { label: '可测试', value: selected?.readyCases || 0, Icon: CheckCircle2, tone: 'emerald' },
    { label: '缺数据', value: selected?.missingJsonCases || 0, Icon: XCircle, tone: 'sky' },
    { label: '异常', value: selected?.invalidCases || 0, Icon: AlertTriangle, tone: 'rose' },
  ];

  const totalPages = Math.max(1, Math.ceil(cases.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pagedCases = useMemo(() => cases.slice((currentPage - 1) * pageSize, currentPage * pageSize), [cases, currentPage, pageSize]);
  useEffect(() => { setPage(1); }, [selectedId, statusFilter, severityFilter, problemTypeFilter, caseSearch, pageSize, cases.length]);

  return (
    <main className="flex min-h-screen bg-slate-100 text-slate-950">
      <AppSidebar />
      <section className="min-w-0 flex-1">
        <header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Dataset 管理</h1>
              <p className="mt-1 text-sm text-slate-500">对话标注数据集：支持 YAML 导入，包含多轮对话、目标轮次和问题标注。</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <a href="/workbench/tasks" className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 shadow-sm">返回评测任务</a>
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
            <div className="mb-4 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm font-semibold text-blue-800">{message}</div>
          )}

          <section className={`grid gap-5 ${datasetPanelOpen ? 'xl:grid-cols-[280px_minmax(0,1fr)]' : 'xl:grid-cols-[52px_minmax(0,1fr)]'}`}>
            {!datasetPanelOpen ? (
              <aside className="hidden rounded-xl border border-slate-200 bg-white p-2 shadow-sm xl:flex xl:flex-col xl:items-center">
                <button onClick={() => setDatasetPanelOpen(true)} title="展开" className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-900">
                  <PanelLeftOpen className="h-5 w-5" />
                </button>
                <div className="mt-2 flex flex-col items-center gap-1 [writing-mode:vertical-rl]">
                  <span className="text-xs font-semibold tracking-wide text-slate-500">Dataset 列表</span>
                  <span className="rounded-full bg-slate-100 px-1.5 py-1 text-[11px] font-semibold text-slate-500">{datasets.length}</span>
                </div>
              </aside>
            ) : (
            <aside className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-3 flex items-center justify-between">
                <span className="text-sm font-bold text-slate-900">Dataset 列表</span>
                <button onClick={() => setDatasetPanelOpen(false)} title="收起" className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700">
                  <PanelLeftClose className="h-4 w-4" />
                </button>
              </div>
              <form onSubmit={handleSearchSubmit} className="mb-4 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500">
                <Search className="h-4 w-4" />
                <input value={datasetSearch} onChange={(e) => setDatasetSearch(e.target.value)} className="w-full bg-transparent outline-none" placeholder="搜索 Dataset" />
              </form>
              <div className="space-y-2">
                {filteredDatasets.map((dataset) => {
                  const isSelected = dataset.id === selectedId;
                  return (
                    <button key={dataset.id} onClick={() => setSelectedId(dataset.id)} className={`w-full rounded-xl border p-3 text-left transition ${isSelected ? 'border-blue-300 bg-blue-50 shadow-sm' : 'border-slate-200 bg-white hover:border-blue-200 hover:bg-slate-50'}`}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h2 className="truncate text-sm font-bold text-slate-950">{dataset.name}</h2>
                          <p className="mt-0.5 truncate text-[11px] leading-4 text-slate-400">{dataset.description || '暂无描述'}</p>
                        </div>
                        {isSelected ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" /> : <Database className="h-4 w-4 shrink-0 text-slate-300" />}
                      </div>
                      <div className="mt-2 flex items-center justify-between">
                        <div className="flex items-baseline gap-1">
                          <span className="text-sm font-bold leading-none text-slate-950">{dataset.totalCases || 0}</span>
                          <span className="text-[11px] text-slate-400">Case</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />可测 {dataset.readyCases || 0}
                          </span>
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
              {/* 导入区域 */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                  <div className="min-w-0">
                    <h2 className="truncate text-lg font-bold">{selected?.name || '请选择或新建 Dataset'}</h2>
                    <p className="mt-1 text-sm text-slate-500">导入 YAML 对话标注数据集，每条 sample 包含 messages、target_turn、label 和 meta。</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Select value={duplicateStrategy} onChange={(v) => setDuplicateStrategy(v as 'overwrite' | 'skip' | 'version')} className="w-40" options={DUPLICATE_STRATEGY_OPTIONS} />
                    <button onClick={openEditDataset} disabled={!selectedId} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40">
                      <Pencil className="h-4 w-4" />编辑
                    </button>
                    <button onClick={deleteDataset} disabled={!selectedId} className="rounded-xl border border-rose-200 bg-white px-3 py-2 text-rose-700 hover:bg-rose-50 disabled:opacity-40">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <button disabled={!selectedId} onClick={() => yamlInputRef.current?.click()} className="group flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left transition hover:border-blue-300 hover:bg-blue-50 disabled:opacity-40">
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-blue-100 text-blue-700 group-hover:bg-blue-600 group-hover:text-white">
                      <Upload className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="text-sm font-semibold text-slate-900">上传 YAML 文件</div>
                      <p className="text-[11px] text-slate-400">支持 .yaml / .yml，多 sample 导入</p>
                    </div>
                  </button>
                  <button disabled={!selectedId} onClick={() => setYamlTextOpen(true)} className="group flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left transition hover:border-blue-300 hover:bg-blue-50 disabled:opacity-40">
                    <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-emerald-100 text-emerald-700 group-hover:bg-emerald-600 group-hover:text-white">
                      <ClipboardPaste className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="text-sm font-semibold text-slate-900">粘贴 YAML 文本</div>
                      <p className="text-[11px] text-slate-400">快速粘贴 YAML 内容导入</p>
                    </div>
                  </button>
                </div>
                <input ref={yamlInputRef} type="file" accept=".yaml,.yml,text/yaml" className="hidden" onChange={(e: ChangeEvent<HTMLInputElement>) => uploadYaml(e.target.files)} />

                {report && (
                  <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
                    <div className="font-bold text-slate-900">最近导入报告：成功 {report.successCount ?? 0} / 总 {report.total ?? 0}{report.errorCount ? `，失败 ${report.errorCount}` : ''}</div>
                    {report.parseErrors?.length ? (
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-rose-700">{report.parseErrors.slice(0, 5).map((err, i) => <li key={i}>{err}</li>)}</ul>
                    ) : null}
                    {report.results?.filter((r) => r.error)?.length ? (
                      <ul className="mt-2 list-disc space-y-1 pl-5 text-rose-700">
                        {report.results.filter((r) => r.error).slice(0, 5).map((r, i) => <li key={i}>{r.sampleId}：{r.error}</li>)}
                      </ul>
                    ) : null}
                  </div>
                )}
              </div>

              {/* Case 列表 */}
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                <div className="flex flex-col gap-4 border-b border-slate-100 p-5 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <h2 className="text-base font-bold">Case List</h2>
                    <p className="mt-1 text-sm text-slate-500">对话标注数据：多轮对话上下文 + 目标轮次 + 问题标签。</p>
                  </div>
                  <div className="grid shrink-0 grid-cols-2 gap-2 sm:grid-cols-4">
                    {statCards.map(({ label, value, Icon, tone }) => (
                      <div key={label} className="flex items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
                        <Icon className={`h-4 w-4 shrink-0 ${tone === 'emerald' ? 'text-emerald-600' : tone === 'rose' ? 'text-rose-600' : tone === 'sky' ? 'text-sky-600' : 'text-slate-500'}`} />
                        <div>
                          <div className="text-lg font-bold leading-none text-slate-950">{value}</div>
                          <div className="mt-1 text-[11px] text-slate-500">{label}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 筛选栏 */}
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-3">
                  <div className="flex min-w-[200px] flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500">
                    <Search className="h-4 w-4" />
                    <input value={caseSearch} onChange={(e) => setCaseSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') loadCases().catch((err) => setMessage(err.message)); }} className="w-full bg-transparent outline-none" placeholder="搜索 sample_id / 备注" />
                  </div>
                  <Select value={statusFilter} onChange={setStatusFilter} className="w-36" placeholder="全部状态" options={[{ value: '', label: '全部状态' }, ...Object.entries(statusMeta).map(([value, meta]) => ({ value, label: meta.label }))]} />
                  <Select value={severityFilter} onChange={setSeverityFilter} className="w-36" placeholder="全部严重度" options={SEVERITY_OPTIONS} />
                  <Select value={problemTypeFilter} onChange={setProblemTypeFilter} className="w-40" placeholder="全部问题类型" options={problemTypeFilterOptions} />
                  <button onClick={() => downloadCaseIdsCsv(cases.map((item) => item.sampleId), selected?.name || 'cases')} disabled={!selectedId || cases.length === 0} className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-bold text-blue-700 hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-40">
                    下载 case_id
                  </button>
                  <button onClick={() => loadCases().catch((e) => setMessage(e.message))} disabled={!selectedId} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-40">
                    <RefreshCw className="h-4 w-4" />刷新
                  </button>
                </div>

                {/* 表格 */}
                <div className="p-5">
                  <div className="thin-scrollbar overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full min-w-[820px] text-left text-sm">
                      <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="whitespace-nowrap px-3 py-2.5 font-semibold">sample_id</th>
                          <th className="whitespace-nowrap px-3 py-2.5 font-semibold">严重度</th>
                          <th className="px-3 py-2.5 font-semibold">问题类型</th>
                          <th className="whitespace-nowrap px-3 py-2.5 font-semibold">状态</th>
                          <th className="px-3 py-2.5 font-semibold">问题描述</th>
                          <th className="whitespace-nowrap px-3 py-2.5 font-semibold">审查状态</th>
                          <th className="min-w-[104px] px-3 py-2.5 text-right font-semibold">操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pagedCases.map((item) => (
                          <tr key={item.id} className="border-t border-slate-100 bg-white transition hover:bg-slate-50">
                            <td className="whitespace-nowrap px-3 py-3 align-middle">
                              <div className="font-mono text-sm font-semibold text-slate-900">{item.sampleId}</div>
                              <div className="mt-1 flex items-center gap-2 text-[11px]">
                                <span className="text-slate-400">v{item.versionNo}</span>
                                {item.sessionId && <span className="text-slate-400">会话 {item.sessionId}</span>}
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 align-middle"><SeverityBadge severity={item.severity} /></td>
                            <td className="max-w-[180px] px-3 py-3 align-middle"><ProblemTypeTags types={item.problemTypes} /></td>
                            <td className="whitespace-nowrap px-3 py-3 align-middle"><StatusBadge status={item.status} /></td>
                            <td className="max-w-[240px] px-3 py-3 align-middle text-slate-600">
                              <div className="line-clamp-2 leading-5">{item.labelComment || '-'}</div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-3 align-middle"><ReviewBadge review={item.reviewStatus} /></td>
                            <td className="min-w-[104px] px-3 py-3 align-middle">
                              <div className="flex items-center justify-end gap-1.5">
                                <button onClick={() => viewCaseDetail(item)} title="查看详情" className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700">
                                  <FileText className="h-3.5 w-3.5" />
                                </button>
                                <button onClick={() => openEditCase(item)} title="编辑" className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700">
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button onClick={() => deleteCase(item)} title="删除" className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700">
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {cases.length === 0 && <div className="p-8 text-center text-sm text-slate-500">暂无 Case，请导入 YAML 数据。</div>}
                  </div>
                </div>

                {/* 分页 */}
                {cases.length > 0 && (
                  <div className="flex flex-col gap-3 border-t border-slate-100 px-5 py-3 text-sm text-slate-600 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-2">
                      <span className="text-slate-500">每页</span>
                      <Select value={String(pageSize)} onChange={(v) => setPageSize(Number(v))} className="w-20" size="sm" options={PAGE_SIZES.map((n) => ({ value: String(n), label: String(n) }))} />
                      <span className="text-slate-500">条 · 共 {cases.length} 条</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={currentPage <= 1} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40">上一页</button>
                      <span className="min-w-[72px] text-center font-bold text-slate-700">{currentPage} / {totalPages}</span>
                      <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={currentPage >= totalPages} className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40">下一页</button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          </section>
        </div>

        {/* 新建 Dataset 弹窗 */}
        {createOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
            <div className="w-full max-w-2xl overflow-hidden rounded-xl bg-white shadow-2xl ring-1 ring-slate-900/10">
              <div className="border-b border-slate-200 bg-slate-50 px-6 py-5">
                <h2 className="text-xl font-bold">新建 Dataset</h2>
                <p className="mt-1 text-sm text-slate-500">用于管理一组对话标注 case，评测 Run 会绑定到 Dataset。</p>
              </div>
              <form onSubmit={createDataset} className="space-y-5 p-6">
                <label className="block"><span className="text-sm font-bold text-slate-700">名称 <b className="text-rose-500">*</b></span><input autoFocus value={newDatasetName} onChange={(e) => setNewDatasetName(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-50" placeholder="例如：外呼标注数据 2026-11" /></label>
                <label className="block"><span className="text-sm font-bold text-slate-700">描述</span><textarea value={newDatasetDescription} onChange={(e) => setNewDatasetDescription(e.target.value)} className="mt-2 h-24 w-full resize-none rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-50" /></label>
                <label className="block"><span className="text-sm font-bold text-slate-700">标签</span><input value={newDatasetTags} onChange={(e) => setNewDatasetTags(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-50" placeholder="逗号分隔" /></label>
                <div className="flex justify-end gap-3 border-t border-slate-100 pt-5">
                  <button type="button" onClick={() => setCreateOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700">取消</button>
                  <button type="submit" disabled={creatingDataset} className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">{creatingDataset ? '创建中...' : '创建'}</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* YAML 粘贴导入弹窗 */}
        {yamlTextOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
            <div className="w-full max-w-3xl rounded-xl bg-white p-5 shadow-xl">
              <h2 className="text-lg font-bold">粘贴 YAML 文本导入</h2>
              <p className="mt-1 text-sm text-slate-500">粘贴 YAML 内容，支持单个或多个 sample（可用 --- 分隔，或多个 sample_id 顶格连续排列，如 evalset.yaml）。</p>
              <textarea value={yamlText} onChange={(e) => setYamlText(e.target.value)} className="mt-4 h-96 w-full rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-5 text-slate-100" placeholder={'sample_id: case_001_1\nmessages:\n  - role: assistant\n    content: ...\ntarget_turn:\n  turn: 1\n  ...'} />
              <div className="mt-4 flex justify-end gap-2">
                <button onClick={() => setYamlTextOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold">取消</button>
                <button onClick={importYamlText} className="rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white">导入</button>
              </div>
            </div>
          </div>
        )}

        {/* 编辑 Dataset 弹窗 */}
        {editDatasetOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
            <div className="w-full max-w-2xl overflow-hidden rounded-xl bg-white shadow-2xl ring-1 ring-slate-900/10">
              <div className="border-b border-slate-200 bg-slate-50 px-6 py-5">
                <h2 className="text-xl font-bold">编辑 Dataset</h2>
              </div>
              <form onSubmit={saveDataset} className="space-y-5 p-6">
                <label className="block"><span className="text-sm font-bold text-slate-700">名称 <b className="text-rose-500">*</b></span><input autoFocus value={editDatasetName} onChange={(e) => setEditDatasetName(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-50" /></label>
                <label className="block"><span className="text-sm font-bold text-slate-700">描述</span><textarea value={editDatasetDescription} onChange={(e) => setEditDatasetDescription(e.target.value)} className="mt-2 h-24 w-full resize-none rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-50" /></label>
                <label className="block"><span className="text-sm font-bold text-slate-700">标签</span><input value={editDatasetTags} onChange={(e) => setEditDatasetTags(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-50" /></label>
                <div className="flex justify-end gap-3 border-t border-slate-100 pt-5">
                  <button type="button" onClick={() => setEditDatasetOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700">取消</button>
                  <button type="submit" disabled={savingDataset} className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">{savingDataset ? '保存中...' : '保存'}</button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* 编辑 Case 弹窗 */}
        {editCaseItem && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
            <form onSubmit={saveCase} className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl ring-1 ring-slate-900/10">
              <div className="border-b border-slate-200 bg-slate-50 px-6 py-4">
                <div className="flex items-center justify-between">
                  <h2 className="truncate text-xl font-bold">编辑 Case <span className="font-mono text-blue-700">{editCaseItem.sampleId}</span></h2>
                  <div className="flex gap-3">
                    <button type="button" onClick={() => setEditCaseItem(null)} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold text-slate-700">取消</button>
                    <button type="submit" disabled={savingCase} className="rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-50">{savingCase ? '保存中...' : '保存'}</button>
                  </div>
                </div>
              </div>
              <div className="flex-1 space-y-4 overflow-y-auto p-6">
                <div className="grid gap-4 md:grid-cols-2">
                  <label className="block"><span className="text-sm font-bold text-slate-700">sample_id</span><input value={editSampleId} onChange={(e) => setEditSampleId(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-4 py-3 text-sm font-mono outline-none focus:border-blue-400" /></label>
                  <label className="block"><span className="text-sm font-bold text-slate-700">严重度</span>
                    <Select value={editSeverity} onChange={setEditSeverity} className="mt-2 w-full" placeholder="（未设置）" options={EDIT_SEVERITY_OPTIONS} />
                  </label>
                </div>
                <div>
                  <span className="text-sm font-bold text-slate-700">问题类型</span>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {problemTypesDict.map((pt) => {
                      const active = editProblemTypes.includes(pt.display);
                      return (
                        <button key={pt.id} type="button" onClick={() => setEditProblemTypes((prev) => active ? prev.filter((x) => x !== pt.display) : [...prev, pt.display])}
                          className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${active ? 'border-violet-400 bg-violet-100 text-violet-800' : 'border-slate-200 bg-white text-slate-600 hover:border-violet-200'}`}>
                          {pt.display}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <label className="block"><span className="text-sm font-bold text-slate-700">问题描述（comment）</span><textarea value={editLabelComment} onChange={(e) => setEditLabelComment(e.target.value)} className="mt-2 h-20 w-full resize-none rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-blue-400" /></label>
                <label className="block"><span className="text-sm font-bold text-slate-700">期望行为（expected_behavior）</span><textarea value={editExpectedBehavior} onChange={(e) => setEditExpectedBehavior(e.target.value)} className="mt-2 h-20 w-full resize-none rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-blue-400" /></label>
                <label className="block"><span className="text-sm font-bold text-slate-700">messages（JSON）</span><textarea value={editMessagesJson} onChange={(e) => setEditMessagesJson(e.target.value)} className="mt-2 h-40 w-full resize-none rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-5 outline-none focus:border-blue-400" /></label>
                <label className="block"><span className="text-sm font-bold text-slate-700">target_turn（JSON）</span><textarea value={editTargetTurnJson} onChange={(e) => setEditTargetTurnJson(e.target.value)} className="mt-2 h-32 w-full resize-none rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-5 outline-none focus:border-blue-400" /></label>
              </div>
            </form>
          </div>
        )}

        {/* Case 详情弹窗 */}
        {detailCase && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
            <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
              <div className="border-b border-slate-200 bg-slate-50 px-6 py-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-xl font-bold">Case 详情 <span className="font-mono text-blue-700">{detailCase.sampleId}</span></h2>
                  <div className="flex items-center gap-2">
                    <CopyButton text={buildCaseYaml(detailCase)} label="复制 YAML" />
                    <button onClick={() => setDetailCase(null)} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700">关闭</button>
                  </div>
                </div>
              </div>
              <div className="flex-1 space-y-4 overflow-y-auto p-6 text-sm">
                <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                  <div><div className="text-xs text-slate-400">严重度</div><div className="mt-1"><SeverityBadge severity={detailCase.severity} /></div></div>
                  <div><div className="text-xs text-slate-400">状态</div><div className="mt-1"><StatusBadge status={detailCase.status} /></div></div>
                  <div><div className="text-xs text-slate-400">审查状态</div><div className="mt-1"><ReviewBadge review={detailCase.reviewStatus} /></div></div>
                  <div><div className="text-xs text-slate-400">标注人</div><div className="mt-1 font-semibold">{detailCase.annotator || '-'}</div></div>
                </div>
                <div><div className="text-xs text-slate-400">问题类型</div><div className="mt-1 flex flex-wrap gap-1">{detailCase.problemTypes?.length ? detailCase.problemTypes.map((t, i) => <span key={i} className="rounded-md border border-violet-200 bg-violet-50 px-2 py-0.5 text-xs text-violet-700">{t}</span>) : '-'}</div></div>
                <div><div className="text-xs text-slate-400">问题描述</div><div className="mt-1 rounded-lg bg-slate-50 p-3">{detailCase.labelComment || '-'}</div></div>
                <div><div className="text-xs text-slate-400">期望行为</div><div className="mt-1 rounded-lg bg-slate-50 p-3">{detailCase.expectedBehavior || '-'}</div></div>
                <div>
                  <div className="text-xs text-slate-400">对话上下文（messages）</div>
                  <div className="mt-1 max-h-64 space-y-2 overflow-y-auto rounded-lg bg-slate-50 p-3">
                    {detailCase.messages?.map((msg, i) => (
                      <div key={i} className={`rounded-lg p-2 ${msg.role === 'assistant' ? 'bg-blue-50' : 'bg-white border border-slate-200'}`}>
                        <div className="text-[10px] font-bold text-slate-400">{msg.role}</div>
                        <div className="mt-1 whitespace-pre-wrap text-xs">{msg.content}</div>
                      </div>
                    )) || '-'}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-400">目标轮次（target_turn）</div>
                  <div className="mt-1 rounded-lg bg-slate-50 p-3">
                    <div className="text-xs"><b>Turn {detailCase.targetTurn?.turn}</b> ({detailCase.targetTurn?.role})</div>
                    <div className="mt-2"><div className="text-[10px] text-slate-400">original_text</div><div className="whitespace-pre-wrap">{detailCase.targetTurn?.original_text}</div></div>
                    <div className="mt-2"><div className="text-[10px] text-slate-400">user_prompt</div><div>{detailCase.targetTurn?.user_prompt}</div></div>
                    {detailCase.targetTurn?.note && <div className="mt-2"><div className="text-[10px] text-slate-400">note</div><div>{detailCase.targetTurn.note}</div></div>}
                  </div>
                </div>
                <div>
                  <div className="flex items-center justify-between">
                    <div className="text-xs text-slate-400">完整 case（YAML，与 evalset.yaml 同构，可直接复制）</div>
                    <CopyButton text={buildCaseYaml(detailCase)} label="复制 YAML" />
                  </div>
                  <pre className="mt-1 max-h-72 overflow-auto rounded-lg bg-slate-950 p-3 font-mono text-[11px] leading-5 text-slate-100">{buildCaseYaml(detailCase)}</pre>
                </div>
              </div>
            </div>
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
