'use client';

import { useEffect, useMemo, useState } from 'react';
import { AppSidebar } from '@/components/AppSidebar';
import ConfirmDialog from '@/components/ConfirmDialog';
import { cachedGet, invalidateCache } from '@/lib/client-cache';
import { JUDGE_PROMPT_TEMPLATE } from '@/lib/prompt-templates';
import { GripVertical, Plus, Save, Search, TerminalSquare, Trash2 } from 'lucide-react';

type PromptVersion = {
  id: string;
  promptId: string;
  versionName: string;
  systemPrompt: string;
  note: string | null;
  versionType: 'manual' | 'run_snapshot';
  contentHash: string;
  sortOrder: number;
  createdAt: string;
};

type PromptUnit = {
  id: string;
  name: string;
  description: string | null;
  tags: string[];
  draftSystemPrompt: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  versions: PromptVersion[];
};

function Sidebar() { return <AppSidebar />; }

export default function PromptsPage() {
  const [units, setUnits] = useState<PromptUnit[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [selectedVersionId, setSelectedVersionId] = useState('');
  // 单元信息
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  // 版本信息
  const [versionName, setVersionName] = useState('');
  const [versionNote, setVersionNote] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [search, setSearch] = useState('');
  const [message, setMessage] = useState('');
  // 新增版本对话
  const [showVersionDialog, setShowVersionDialog] = useState(false);
  const [newVersionName, setNewVersionName] = useState('');
  const [newVersionContent, setNewVersionContent] = useState('');
  const [newVersionNote, setNewVersionNote] = useState('');
  const [creatingVersion, setCreatingVersion] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: React.ReactNode;
    detail?: React.ReactNode;
    tone?: 'danger' | 'primary';
    confirmText?: string;
    onConfirm: () => Promise<void> | void;
  } | null>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);
  // 拖拽排序状态（Prompt 列表 / 版本标签各一套）
  const [draggingUnitId, setDraggingUnitId] = useState('');
  const [unitDropTarget, setUnitDropTarget] = useState<{ id: string; position: 'before' | 'after' } | null>(null);
  const [draggingVersionId, setDraggingVersionId] = useState('');
  const [versionDropTarget, setVersionDropTarget] = useState<{ id: string; position: 'before' | 'after' } | null>(null);

  /** 根据鼠标位置判断落在目标元素的前半/后半（列表用纵向 clientY，横排标签用 clientX） */
  function dropPosition(event: React.DragEvent<HTMLElement>, axis: 'x' | 'y' = 'y'): 'before' | 'after' {
    const rect = event.currentTarget.getBoundingClientRect();
    const cursor = axis === 'x' ? event.clientX : event.clientY;
    const start = axis === 'x' ? rect.left : rect.top;
    const size = axis === 'x' ? rect.width : rect.height;
    return cursor < start + size / 2 ? 'before' : 'after';
  }

  function resetUnitDrag() {
    setDraggingUnitId('');
    setUnitDropTarget(null);
  }

  function resetVersionDrag() {
    setDraggingVersionId('');
    setVersionDropTarget(null);
  }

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

  const selectedUnit = units.find((unit) => unit.id === selectedId) || null;
  const selectedVersion = selectedUnit?.versions.find((version) => version.id === selectedVersionId) || null;

  function selectVersion(version: PromptVersion) {
    setSelectedVersionId(version.id);
    setVersionName(version.versionName);
    setVersionNote(version.note || '');
    setSystemPrompt(version.systemPrompt || '');
  }

  function selectUnit(unit: PromptUnit, nextVersionId?: string) {
    setSelectedId(unit.id);
    setName(unit.name);
    setDescription(unit.description || '');
    setTags((unit.tags || []).join(', '));
    const versions = unit.versions || [];
    const candidate = nextVersionId && versions.some((version) => version.id === nextVersionId)
      ? nextVersionId
      : versions[versions.length - 1]?.id || '';
    const target = versions.find((version) => version.id === candidate);
    if (target) {
      selectVersion(target);
    } else {
      setSelectedVersionId('');
      setVersionName('');
      setVersionNote('');
      setSystemPrompt('');
    }
  }

  async function refreshAll(nextSelectedId?: string, nextVersionId?: string, force = false) {
    const res = await cachedGet<{ prompts?: PromptUnit[]; error?: string }>('/api/prompts', { force });
    if (!res.ok) throw new Error(res.data?.error || '加载 Prompt 失败');
    const list: PromptUnit[] = res.data?.prompts || [];
    setUnits(list);

    const candidate = nextSelectedId || selectedId || list[0]?.id || '';
    const target = list.find((unit) => unit.id === candidate) || list[0];
    if (target) selectUnit(target, nextVersionId);
  }

  useEffect(() => {
    const initialId = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('promptId') || undefined : undefined;
    refreshAll(initialId).catch((e) => setMessage(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filteredUnits = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return units;
    return units.filter((unit) =>
      `${unit.name} ${unit.description || ''} ${(unit.tags || []).join(' ')}`.toLowerCase().includes(keyword)
    );
  }, [units, search]);

  async function createUnit() {
    const res = await fetch('/api/prompts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '新 Prompt', description: '', tags: [], versionName: '1.0', systemPrompt: JUDGE_PROMPT_TEMPLATE }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error || '创建失败');
      return;
    }
    setMessage('Prompt 已创建（内置版本 1.0）');
    invalidateCache('/api/prompts');
    const created: PromptUnit | undefined = data.prompt;
    await refreshAll(created?.id, created?.versions?.[0]?.id, true);
  }

  /**
   * 底部统一保存：一次把「Prompt 信息（名称/标签/描述）」和「当前版本内容」都存下来。
   * 原来是页头一个「保存 Prompt」、版本区底部一个「保存版本」，容易漏点其中一个。
   */
  async function saveAll() {
    if (!selectedId) return;
    const errors: string[] = [];

    const unitRes = await fetch(`/api/prompts/${selectedId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, description, tags }),
    });
    const unitData = await unitRes.json().catch(() => ({}));
    if (!unitRes.ok) errors.push(unitData.error || 'Prompt 信息保存失败');

    let savedVersion = false;
    if (selectedVersionId) {
      const versionRes = await fetch(`/api/prompts/${selectedId}/versions/${selectedVersionId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionName, systemPrompt, note: versionNote }),
      });
      const versionData = await versionRes.json().catch(() => ({}));
      if (!versionRes.ok) errors.push(versionData.error || '版本内容保存失败');
      else savedVersion = true;
    }

    if (errors.length > 0) {
      setMessage(errors.join('；'));
      return;
    }
    setMessage(savedVersion ? '已保存（Prompt 信息 + 版本内容）' : 'Prompt 信息已保存（当前未选中版本）');
    invalidateCache('/api/prompts');
    await refreshAll(selectedId, selectedVersionId, true);
  }

  /** 保存前先弹确认框，避免误触覆盖当前环境的版本内容 */
  function requestSaveConfirm() {
    setConfirmState({
      title: '确认保存',
      message: (
        <>
          确认保存 Prompt <span className="font-semibold text-slate-900">「{name || selectedId}」</span>
          {selectedVersionId ? <>及其当前版本内容？保存后仅更新当前环境，不影响线上。</> : '的 Prompt 信息？'}
        </>
      ),
      detail: '线上与测试环境的数据库相互独立；运行中的评测不受影响，后续运行将使用新内容。',
      tone: 'primary',
      confirmText: '保存',
      onConfirm: saveAll,
    });
  }

  function deleteUnit() {
    if (!selectedId) return;
    setConfirmState({
      title: '删除 Prompt',
      message: <>确认删除 Prompt <span className="font-semibold text-slate-900">「{name || selectedId}」</span>？其全部版本与相关运行记录将一并删除。</>,
      detail: '此操作不可恢复。',
      onConfirm: async () => {
        const res = await fetch(`/api/prompts/${selectedId}`, { method: 'DELETE' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setMessage(data.error || '删除失败');
          return;
        }
        const deletedRuns = Number(data.deletedRuns || 0);
        setMessage(deletedRuns > 0 ? `Prompt 已删除（含 ${deletedRuns} 条运行记录）` : 'Prompt 已删除');
        setSelectedId('');
        invalidateCache('/api/prompts');
        await refreshAll('', undefined, true);
      },
    });
  }

  function openVersionDialog() {
    if (!selectedId) return;
    // 预填：默认延续当前版本内容，改完存成新版本
    setNewVersionName('');
    setNewVersionContent(selectedVersion ? selectedVersion.systemPrompt : (selectedUnit?.draftSystemPrompt || JUDGE_PROMPT_TEMPLATE));
    setNewVersionNote('');
    setShowVersionDialog(true);
  }

  async function createVersion() {
    if (!selectedId) return;
    const vName = newVersionName.trim();
    if (!vName) {
      setMessage('请填写版本名称（如 1.0、2.0）');
      return;
    }
    if (!newVersionContent.trim()) {
      setMessage('版本内容不能为空');
      return;
    }
    setCreatingVersion(true);
    try {
      const res = await fetch(`/api/prompts/${selectedId}/versions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ versionName: vName, systemPrompt: newVersionContent, note: newVersionNote || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(data.error || '创建版本失败');
        return;
      }
      setShowVersionDialog(false);
      setMessage(`版本「${vName}」已创建`);
      invalidateCache('/api/prompts');
      await refreshAll(selectedId, data.version?.id, true);
    } finally {
      setCreatingVersion(false);
    }
  }

  function deleteVersion() {
    if (!selectedId || !selectedVersionId) return;
    setConfirmState({
      title: '删除版本',
      message: <>确认删除版本 <span className="font-semibold text-slate-900">「{versionName || selectedVersionId}」</span>？</>,
      detail: '运行记录会保留，仅解除与该版本的关联；此操作不可恢复。',
      onConfirm: async () => {
        const res = await fetch(`/api/prompts/${selectedId}/versions/${selectedVersionId}`, { method: 'DELETE' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setMessage(data.error || '删除版本失败');
          return;
        }
        const detachedRuns = Number(data.detachedRuns || 0);
        setMessage(detachedRuns > 0 ? `版本已删除（${detachedRuns} 条运行记录已解除版本关联，运行记录保留）` : '版本已删除');
        invalidateCache('/api/prompts');
        await refreshAll(selectedId, undefined, true);
      },
    });
  }

  /** 把 from 位置的元素移动到 targetId 前/后，返回新数组（用于拖拽排序） */
  function moveByDrop<T extends { id: string }>(list: T[], fromId: string, targetId: string, position: 'before' | 'after'): T[] {
    if (fromId === targetId) return list;
    const fromIndex = list.findIndex((item) => item.id === fromId);
    if (fromIndex < 0) return list;
    const next = [...list];
    const [item] = next.splice(fromIndex, 1);
    const targetIndex = next.findIndex((entry) => entry.id === targetId);
    if (targetIndex < 0) return list;
    next.splice(position === 'before' ? targetIndex : targetIndex + 1, 0, item);
    return next;
  }

  // Prompt 单元调序（拖拽落位后整单持久化；搜索过滤时禁用拖拽，避免只排到过滤结果里）
  async function reorderUnits(fromId: string, targetId: string, position: 'before' | 'after') {
    if (search.trim()) return;
    const next = moveByDrop(units, fromId, targetId, position);
    if (next.every((unit, index) => unit.id === units[index]?.id)) return;
    setUnits(next);
    try {
      const res = await fetch('/api/prompts/reorder', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: next.map((unit) => unit.id) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '顺序保存失败');
      setMessage('Prompt 顺序已保存');
      invalidateCache('/api/prompts');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '顺序保存失败');
      await refreshAll(selectedId, selectedVersionId, true).catch(() => {});
    }
  }

  // 版本调序（拖拽版本标签落位后持久化）
  async function reorderVersions(fromId: string, targetId: string, position: 'before' | 'after') {
    if (!selectedId || !selectedUnit) return;
    const versions = selectedUnit.versions || [];
    const nextVersions = moveByDrop(versions, fromId, targetId, position);
    if (nextVersions.every((version, index) => version.id === versions[index]?.id)) return;
    setUnits((prev) => prev.map((unit) => (unit.id === selectedId ? { ...unit, versions: nextVersions } : unit)));
    try {
      const res = await fetch(`/api/prompts/${selectedId}/versions/reorder`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: nextVersions.map((version) => version.id) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || '版本顺序保存失败');
      setMessage('版本顺序已保存');
      invalidateCache('/api/prompts');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '版本顺序保存失败');
      await refreshAll(selectedId, selectedVersionId, true).catch(() => {});
    }
  }

  return (
    <main className="flex min-h-screen bg-slate-100 text-slate-950">
      <Sidebar />
      <section className="min-w-0 flex-1">
        <header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <h1 className="flex items-center gap-2 text-xl font-black text-slate-900">
                <TerminalSquare className="h-5 w-5 text-blue-600" /> Prompt 管理
              </h1>
              <p className="mt-1 text-xs text-slate-500">以 Prompt 为单位管理；每个 Prompt 内置多个版本，可自由切换、新增、删除。左侧列表与版本标签都支持按住拖动排序，改动由底部「保存」一次性提交。</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <a href="/workbench" className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">返回工作台</a>
              <button onClick={createUnit} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white"><Plus className="h-4 w-4" />新建 Prompt</button>
            </div>
          </div>
        </header>

        <div className="px-5 py-5 md:px-8">
          {message && <div className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold">{message}</div>}

          {showVersionDialog && (
            <div className="mb-5 rounded-2xl border border-blue-200 bg-white p-5 shadow-sm">
              <h2 className="text-lg font-bold">新增版本</h2>
              <p className="mt-1 text-xs text-slate-500">默认复制当前版本内容，可在此基础上修改后另存为新版本。</p>
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <label className="text-sm font-bold">版本名称<input value={newVersionName} onChange={(e) => setNewVersionName(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2" placeholder="如 1.0、2.0" autoFocus /></label>
                <label className="text-sm font-bold">备注<input value={newVersionNote} onChange={(e) => setNewVersionNote(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2" placeholder="这个版本改了什么（可选）" /></label>
              </div>
              <label className="mt-4 block text-sm font-bold">
                System Prompt
                <textarea value={newVersionContent} onChange={(e) => setNewVersionContent(e.target.value)} className="mt-2 h-56 w-full rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-sm leading-6 text-slate-900 focus:border-blue-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-100" />
              </label>
              <div className="mt-4 flex gap-2">
                <button onClick={createVersion} disabled={creatingVersion} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-40">{creatingVersion ? '创建中…' : '创建版本'}</button>
                <button onClick={() => setShowVersionDialog(false)} disabled={creatingVersion} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold disabled:opacity-40">取消</button>
              </div>
            </div>
          )}

          <section className="grid gap-5 xl:grid-cols-[360px_1fr]">
            <aside className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500">
                <Search className="h-4 w-4" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} className="w-full bg-transparent outline-none" placeholder="搜索 Prompt" />
              </div>
              <div className="space-y-1.5">
                {filteredUnits.length === 0 && (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center">
                    <p className="text-sm font-bold text-slate-700">{units.length === 0 ? '还没有 Prompt' : '没有匹配的 Prompt'}</p>
                    <p className="mt-1 text-xs leading-5 text-slate-500">{units.length === 0 ? '点击右上角「新建 Prompt」开始；每个 Prompt 内置多个版本。' : '换个关键词试试。'}</p>
                    {units.length === 0 && (
                      <button onClick={createUnit} className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white">
                        <Plus className="h-3.5 w-3.5" />新建 Prompt
                      </button>
                    )}
                  </div>
                )}
                {filteredUnits.map((unit) => {
                  const dragDisabled = Boolean(search.trim());
                  const isDragging = draggingUnitId === unit.id;
                  const dropHint = unitDropTarget?.id === unit.id ? unitDropTarget.position : null;
                  return (
                    <div
                      key={unit.id}
                      onDragOver={(event) => {
                        if (!draggingUnitId) return;
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'move';
                        const position = dropPosition(event);
                        setUnitDropTarget((prev) => (prev?.id === unit.id && prev.position === position ? prev : { id: unit.id, position }));
                      }}
                      onDrop={(event) => {
                        if (!draggingUnitId) return;
                        event.preventDefault();
                        const position = dropPosition(event);
                        const fromId = draggingUnitId;
                        resetUnitDrag();
                        void reorderUnits(fromId, unit.id, position);
                      }}
                      className={`relative flex items-start gap-1.5 rounded-xl border px-2 py-2.5 transition ${
                        isDragging ? 'opacity-40' : ''
                      } ${unit.id === selectedId ? 'border-blue-300 bg-blue-50/60 ring-1 ring-blue-100' : 'border-transparent hover:border-slate-200 hover:bg-slate-50'} ${
                        dropHint === 'before' ? 'before:absolute before:inset-x-2 before:-top-[3px] before:h-0.5 before:rounded-full before:bg-blue-500' : ''
                      } ${dropHint === 'after' ? 'after:absolute after:inset-x-2 after:-bottom-[3px] after:h-0.5 after:rounded-full after:bg-blue-500' : ''}`}
                    >
                      {/* 拖拽手柄：只有这里可拖，避免点选 Prompt / 选文字时误触发拖拽 */}
                      <span
                        draggable={!dragDisabled}
                        onDragStart={(event) => {
                          if (dragDisabled) return;
                          setDraggingUnitId(unit.id);
                          event.dataTransfer.effectAllowed = 'move';
                          // Firefox 要求设置数据，否则不触发拖拽
                          event.dataTransfer.setData('text/plain', unit.id);
                          // 拖拽影像用整行，比只有一个小手柄更直观
                          const row = event.currentTarget.parentElement;
                          if (row) event.dataTransfer.setDragImage(row, 24, 20);
                        }}
                        onDragEnd={resetUnitDrag}
                        title={dragDisabled ? '清空搜索后可拖动排序' : '按住拖动调整顺序'}
                        className={`mt-0.5 shrink-0 rounded p-0.5 ${dragDisabled ? 'cursor-not-allowed text-slate-200' : 'cursor-grab text-slate-300 hover:bg-slate-100 hover:text-slate-500 active:cursor-grabbing'}`}
                      >
                        <GripVertical className="h-4 w-4" />
                      </span>
                      <button onClick={() => selectUnit(unit)} className="min-w-0 flex-1 text-left">
                        <div className="flex items-center gap-2">
                          <span className={`min-w-0 flex-1 truncate text-sm font-bold ${unit.id === selectedId ? 'text-blue-700' : 'text-slate-900'}`} title={unit.name}>{unit.name}</span>
                          <span className="shrink-0 rounded-full bg-slate-100 px-1.5 text-xs font-semibold text-slate-500">{unit.versions?.length || 0} 版</span>
                        </div>
                        <p className="mt-0.5 line-clamp-1 text-xs text-slate-500">{unit.description || '暂无描述'}</p>
                      </button>
                    </div>
                  );
                })}
              </div>
            </aside>

            <section className="space-y-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="mb-5 flex items-center justify-between">
                  <div>
                    <h2 className="text-xl font-bold">{selectedId ? name || '未命名 Prompt' : '请选择或新建 Prompt'}</h2>
                    <p className="mt-1 text-sm text-slate-500">{selectedUnit ? `共 ${selectedUnit.versions?.length || 0} 个版本` : 'Prompt 信息与版本都在这里管理'}</p>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={deleteUnit} disabled={!selectedId} title="删除 Prompt" className="rounded-xl border border-rose-200 px-3 py-2.5 text-rose-700 disabled:opacity-40"><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <label className="text-sm font-bold">
                    名称
                    <input value={name} onChange={(e) => setName(e.target.value)} disabled={!selectedId} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2 disabled:opacity-40" />
                  </label>
                  <label className="text-sm font-bold">
                    标签
                    <input value={tags} onChange={(e) => setTags(e.target.value)} disabled={!selectedId} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2 disabled:opacity-40" placeholder="课堂,badcase" />
                  </label>
                </div>
                <label className="mt-4 block text-sm font-bold">
                  描述
                  <input value={description} onChange={(e) => setDescription(e.target.value)} disabled={!selectedId} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2 disabled:opacity-40" />
                </label>

                {/* ── 版本区 ── */}
                <div className="mt-6 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-slate-700">版本</span>
                    <span className="text-[11px] text-slate-400">拖动标签可调整顺序</span>
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      {(selectedUnit?.versions || []).map((version) => {
                        const isDragging = draggingVersionId === version.id;
                        const dropHint = versionDropTarget?.id === version.id ? versionDropTarget.position : null;
                        return (
                          // 用 span 而不是 button：部分浏览器（Firefox/Safari）对原生 <button draggable> 支持不稳定
                          <span
                            key={version.id}
                            role="button"
                            tabIndex={0}
                            draggable
                            onClick={() => selectVersion(version)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                selectVersion(version);
                              }
                            }}
                            onDragStart={(event) => {
                              setDraggingVersionId(version.id);
                              event.dataTransfer.effectAllowed = 'move';
                              event.dataTransfer.setData('text/plain', version.id);
                            }}
                            onDragEnd={resetVersionDrag}
                            onDragOver={(event) => {
                              if (!draggingVersionId) return;
                              event.preventDefault();
                              event.dataTransfer.dropEffect = 'move';
                              const position = dropPosition(event, 'x');
                              setVersionDropTarget((prev) => (prev?.id === version.id && prev.position === position ? prev : { id: version.id, position }));
                            }}
                            onDrop={(event) => {
                              if (!draggingVersionId) return;
                              event.preventDefault();
                              const position = dropPosition(event, 'x');
                              const fromId = draggingVersionId;
                              resetVersionDrag();
                              void reorderVersions(fromId, version.id, position);
                            }}
                            className={`inline-block cursor-grab select-none rounded-full px-2.5 py-1 text-xs font-bold transition active:cursor-grabbing ${isDragging ? 'opacity-40' : ''} ${
                              version.id === selectedVersionId ? 'bg-blue-600 text-white shadow-sm' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            } ${
                              dropHint === 'before' ? 'shadow-[-3px_0_0_0_#3b82f6]' : ''
                            } ${dropHint === 'after' ? 'shadow-[3px_0_0_0_#3b82f6]' : ''}`}
                            title={`${version.versionName}${version.note ? `｜${version.note}` : ''}（拖动可调整顺序）`}
                          >
                            {version.versionName}
                          </span>
                        );
                      })}
                      {selectedUnit && (selectedUnit.versions?.length || 0) === 0 && (
                        <span className="text-xs text-slate-400">暂无版本，点右侧「新增版本」创建</span>
                      )}
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <button onClick={openVersionDialog} disabled={!selectedId} className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-700 disabled:opacity-40"><Plus className="h-3.5 w-3.5" />新增版本</button>
                      <button onClick={deleteVersion} disabled={!selectedVersionId} className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-bold text-rose-700 disabled:opacity-40"><Trash2 className="h-3.5 w-3.5" />删除版本</button>
                    </div>
                  </div>

                  {selectedVersion ? (
                    <div className="mt-4">
                      <div className="grid gap-4 md:grid-cols-2">
                        <label className="text-sm font-bold">
                          版本名称
                          <input value={versionName} onChange={(e) => setVersionName(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-2" placeholder="如 1.0、2.0" />
                        </label>
                        <label className="text-sm font-bold">
                          备注
                          <input value={versionNote} onChange={(e) => setVersionNote(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 bg-white px-3 py-2" placeholder="这个版本改了什么（可选）" />
                        </label>
                      </div>
                      <div className="mt-4">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-bold">System Prompt</span>
                          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-500">{systemPrompt.length} 字符</span>
                        </div>
                        <textarea value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} className="mt-2 h-80 w-full rounded-xl border border-slate-200 bg-white p-4 font-mono text-sm leading-6 text-slate-900 focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100" />
                      </div>
                      <div className="mt-3 flex items-center justify-end gap-3">
                        <span className="text-[11px] text-slate-400">同时保存上方 Prompt 信息（名称 / 标签 / 描述）与本版本内容</span>
                        <button
                          onClick={requestSaveConfirm}
                          title="一次保存 Prompt 信息（名称/标签/描述）与当前版本内容"
                          className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white"
                        >
                          <Save className="h-4 w-4" />保存
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-4 rounded-xl border border-dashed border-slate-200 bg-white px-4 py-8 text-center">
                      <p className="text-sm font-bold text-slate-700">{selectedId ? '未选择版本' : '先选择一个 Prompt'}</p>
                      <p className="mt-1 text-xs leading-5 text-slate-500">
                        {selectedId ? '点击上方版本标签切换，或「新增版本」创建第一个版本。' : '左侧选择 Prompt 后，这里展示它的版本与内容。'}
                      </p>
                      {selectedId && (
                        <div className="mt-3 flex items-center justify-center gap-2">
                          <button onClick={openVersionDialog} className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white">
                            <Plus className="h-3.5 w-3.5" />新增版本
                          </button>
                          <button onClick={requestSaveConfirm} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700">
                            <Save className="h-3.5 w-3.5" />仅保存 Prompt 信息
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </section>
          </section>
        </div>
        <ConfirmDialog
          open={!!confirmState}
          title={confirmState?.title}
          message={confirmState?.message}
          detail={confirmState?.detail}
          tone={confirmState?.tone ?? 'danger'}
          confirmText={confirmState?.confirmText ?? '确认删除'}
          loading={confirmLoading}
          onConfirm={runConfirm}
          onCancel={() => { if (!confirmLoading) setConfirmState(null); }}
        />
      </section>
    </main>
  );
}
