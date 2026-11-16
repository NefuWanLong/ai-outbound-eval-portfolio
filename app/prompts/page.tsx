'use client';

import { useEffect, useMemo, useState } from 'react';
import { AppSidebar } from '@/components/AppSidebar';
import ConfirmDialog from '@/components/ConfirmDialog';
import { cachedGet, invalidateCache } from '@/lib/client-cache';
import { JUDGE_PROMPT_TEMPLATE } from '@/lib/prompt-templates';
import { ChevronDown, ChevronRight, Pencil, Plus, Save, Search, TerminalSquare, Trash2 } from 'lucide-react';

type PromptGroup = { id: string; name: string; description: string | null; promptCount?: number };
type Prompt = {
  id: string;
  groupId: string | null;
  groupName?: string | null;
  name: string;
  description: string | null;
  tags: string[];
  draftSystemPrompt: string;
  latestVersionName?: string | null;
  versionCount?: number;
};

function Sidebar() { return <AppSidebar />; }

export default function PromptsPage() {
  const [groups, setGroups] = useState<PromptGroup[]>([]);
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [search, setSearch] = useState('');
  const [message, setMessage] = useState('');
  const [showGroupDialog, setShowGroupDialog] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDescription, setNewGroupDescription] = useState('');
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [editingGroupId, setEditingGroupId] = useState('');
  const [editGroupName, setEditGroupName] = useState('');
  const [editGroupDescription, setEditGroupDescription] = useState('');
  const [savingGroup, setSavingGroup] = useState(false);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    message: React.ReactNode;
    detail?: React.ReactNode;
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

  async function refreshAll(nextSelectedPromptId?: string, nextSelectedGroupId?: string, force = false) {
    const [groupRes, promptRes] = await Promise.all([
      cachedGet<{ groups?: PromptGroup[]; error?: string }>('/api/prompt-groups', { force }),
      cachedGet<{ prompts?: Prompt[]; error?: string }>('/api/prompts', { force }),
    ]);
    if (!groupRes.ok) throw new Error(groupRes.data?.error || '加载 Prompt 分组失败');
    if (!promptRes.ok) throw new Error(promptRes.data?.error || '加载 Prompt 失败');

    const groupList: PromptGroup[] = groupRes.data?.groups || [];
    const promptList: Prompt[] = promptRes.data?.prompts || [];
    setGroups(groupList);
    setPrompts(promptList);

    const groupCandidate = nextSelectedGroupId || selectedGroupId || groupList[0]?.id || '';
    const nextGroupId = groupList.some((group) => group.id === groupCandidate) ? groupCandidate : groupList[0]?.id || '';
    if (nextGroupId) setSelectedGroupId(nextGroupId);

    const promptCandidate = nextSelectedPromptId || selectedId || promptList.find((item) => item.groupId === nextGroupId)?.id || promptList[0]?.id || '';
    const target = promptList.find((item) => item.id === promptCandidate) || promptList[0];
    if (target) selectPrompt(target);
  }

  function selectPrompt(prompt: Prompt) {
    setSelectedId(prompt.id);
    setSelectedGroupId(prompt.groupId || selectedGroupId);
    setName(prompt.name);
    setDescription(prompt.description || '');
    setTags((prompt.tags || []).join(', '));
    setSystemPrompt(prompt.draftSystemPrompt || '');
  }

  useEffect(() => {
    const initialId = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('promptId') || undefined : undefined;
    refreshAll(initialId).catch((e) => setMessage(e.message));
  }, []);

  const groupedPrompts = useMemo(() => {
    return groups.map((group) => ({
      ...group,
      prompts: prompts.filter((prompt) => prompt.groupId === group.id && `${prompt.name} ${prompt.description || ''} ${(prompt.tags || []).join(' ')}`.toLowerCase().includes(search.toLowerCase())),
    }));
  }, [groups, prompts, search]);
  const selectedGroup = groups.find((group) => group.id === selectedGroupId);

  async function createGroup() {
    const groupName = newGroupName.trim();
    if (!groupName) {
      setMessage('请填写分组名称');
      return;
    }
    const res = await fetch('/api/prompt-groups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: groupName, description: newGroupDescription }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error || '创建分组失败');
      return;
    }
    setShowGroupDialog(false);
    setNewGroupName('');
    setNewGroupDescription('');
    setMessage('Prompt 分组已创建');
    invalidateCache('/api/prompt-groups', '/api/prompts');
    await refreshAll(selectedId, data.group.id);
  }

  async function deleteGroup(groupId: string) {
    const group = groups.find((item) => item.id === groupId);
    if (!group) return;
    const promptCount = prompts.filter((prompt) => prompt.groupId === groupId).length;
    if (promptCount > 0) {
      setMessage(`该分组下还有 ${promptCount} 个 Prompt，请先把它们移动到其他分组，或删除组内 Prompt 后再删除分组。`);
      return;
    }
    setConfirmState({
      title: '删除 Prompt 分组',
      message: <>确认删除分组 <span className="font-semibold text-slate-900">「{group.name}」</span>？</>,
      detail: '此操作不可恢复。',
      onConfirm: async () => {
        const res = await fetch(`/api/prompt-groups/${groupId}`, { method: 'DELETE' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setMessage(data.error || '删除分组失败');
          return;
        }
        setMessage('Prompt 分组已删除');
        if (selectedGroupId === groupId) setSelectedGroupId('');
        invalidateCache('/api/prompt-groups', '/api/prompts');
        await refreshAll(selectedId, '');
      },
    });
  }

  function toggleGroupCollapsed(groupId: string) {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  }

  function startEditGroup(group: PromptGroup) {
    setEditingGroupId(group.id);
    setEditGroupName(group.name);
    setEditGroupDescription(group.description || '');
  }

  function cancelEditGroup() {
    setEditingGroupId('');
    setEditGroupName('');
    setEditGroupDescription('');
  }

  async function saveGroup(groupId: string) {
    const groupName = editGroupName.trim();
    if (!groupName) {
      setMessage('分组名称不能为空');
      return;
    }
    setSavingGroup(true);
    try {
      const res = await fetch(`/api/prompt-groups/${groupId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: groupName, description: editGroupDescription }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMessage(data.error || '更新分组失败');
        return;
      }
      setMessage('分组信息已更新');
      cancelEditGroup();
      invalidateCache('/api/prompt-groups', '/api/prompts');
      await refreshAll(selectedId, groupId);
    } finally {
      setSavingGroup(false);
    }
  }

  async function createPrompt() {
    if (!selectedGroupId) {
      setMessage('请先选择或创建一个 Prompt 分组');
      return;
    }
    const res = await fetch('/api/prompts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groupId: selectedGroupId, name: '新 Prompt', description: '', tags: [], systemPrompt: JUDGE_PROMPT_TEMPLATE }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error || '创建失败');
      return;
    }
    setMessage('Prompt 已创建');
    invalidateCache('/api/prompt-groups', '/api/prompts');
    await refreshAll(data.prompt.id, selectedGroupId);
  }

  async function saveDraft() {
    if (!selectedId) return;
    const res = await fetch(`/api/prompts/${selectedId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groupId: selectedGroupId, name, description, tags, draftSystemPrompt: systemPrompt }),
    });
    const data = await res.json();
    setMessage(res.ok ? '草稿已保存' : data.error || '保存失败');
    if (res.ok) {
      invalidateCache('/api/prompt-groups', '/api/prompts');
      await refreshAll(selectedId, selectedGroupId);
    }
  }

  function deletePrompt() {
    if (!selectedId) return;
    setConfirmState({
      title: '删除 Prompt',
      message: <>确认删除 Prompt <span className="font-semibold text-slate-900">「{name || selectedId}」</span>？相关运行记录将一并删除。</>,
      detail: '此操作不可恢复。',
      onConfirm: async () => {
        const res = await fetch(`/api/prompts/${selectedId}`, { method: 'DELETE' });
        setMessage(res.ok ? 'Prompt 已删除' : '删除失败');
        setSelectedId('');
        invalidateCache('/api/prompt-groups', '/api/prompts');
        await refreshAll('', selectedGroupId);
      },
    });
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
            </div>
            <div className="flex flex-wrap gap-2">
              <a href="/workbench" className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">返回工作台</a>
              <button onClick={() => setShowGroupDialog(true)} className="inline-flex items-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm font-bold text-blue-700"><Plus className="h-4 w-4" />新建分组</button>
              <button onClick={createPrompt} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white"><Plus className="h-4 w-4" />新建 Prompt</button>
            </div>
          </div>
        </header>

        <div className="px-5 py-5 md:px-8">
          {message && <div className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold">{message}</div>}

          {showGroupDialog && (
            <div className="mb-5 rounded-2xl border border-blue-200 bg-white p-5 shadow-sm">
              <h2 className="text-lg font-bold">新建 Prompt 分组</h2>
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <label className="text-sm font-bold">分组名称<input value={newGroupName} onChange={(e) => setNewGroupName(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2" placeholder="例如：知识类错误｜模型幻觉" /></label>
                <label className="text-sm font-bold">描述<input value={newGroupDescription} onChange={(e) => setNewGroupDescription(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2" placeholder="这个分组主要评测什么" /></label>
              </div>
              <div className="mt-4 flex gap-2">
                <button onClick={createGroup} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white">创建分组</button>
                <button onClick={() => setShowGroupDialog(false)} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold">取消</button>
              </div>
            </div>
          )}

          <section className="grid gap-5 xl:grid-cols-[420px_1fr]">
            <aside className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500">
                <Search className="h-4 w-4" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} className="w-full bg-transparent outline-none" placeholder="搜索 Prompt" />
              </div>
              <div className="space-y-4">
                {groupedPrompts.length === 0 && (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center">
                    <p className="text-sm font-bold text-slate-700">还没有 Prompt 分组</p>
                    <p className="mt-1 text-xs leading-5 text-slate-500">先点击右上角「新建分组」，再在分组里新建 Prompt。</p>
                    <button onClick={() => setShowGroupDialog(true)} className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white">
                      <Plus className="h-3.5 w-3.5" />新建分组
                    </button>
                  </div>
                )}
                {groupedPrompts.map((group) => {
                  const collapsed = !!collapsedGroups[group.id];
                  const isEditing = editingGroupId === group.id;
                  return (
                  <div key={group.id}>
                    {isEditing ? (
                      <div className="rounded-lg border border-blue-200 bg-blue-50/60 p-3">
                        <input
                          value={editGroupName}
                          onChange={(e) => setEditGroupName(e.target.value)}
                          className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-bold"
                          placeholder="分组名称"
                          autoFocus
                        />
                        <input
                          value={editGroupDescription}
                          onChange={(e) => setEditGroupDescription(e.target.value)}
                          className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                          placeholder="分组描述"
                        />
                        <div className="mt-2 flex gap-2">
                          <button
                            onClick={() => saveGroup(group.id)}
                            disabled={savingGroup}
                            className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-40"
                          >
                            保存
                          </button>
                          <button onClick={cancelEditGroup} disabled={savingGroup} className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 disabled:opacity-40">取消</button>
                        </div>
                      </div>
                    ) : (
                    <div className={`group flex items-center gap-1 rounded-lg px-2 py-1.5 transition ${group.id === selectedGroupId ? 'bg-blue-50' : 'hover:bg-slate-50'}`}>
                      <button
                        onClick={() => toggleGroupCollapsed(group.id)}
                        title={collapsed ? '展开分组' : '收起分组'}
                        className="shrink-0 rounded-md p-0.5 text-slate-400 transition hover:bg-slate-200 hover:text-slate-600"
                      >
                        {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </button>
                      <button onClick={() => setSelectedGroupId(group.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                        <span className={`truncate text-sm font-bold text-slate-900`} title={group.description || group.name}>{group.name}</span>
                        <span className="shrink-0 rounded-full bg-slate-100 px-1.5 text-xs font-semibold text-slate-500">{group.prompts.length}</span>
                      </button>
                      <button
                        onClick={() => startEditGroup(group)}
                        title="编辑分组信息"
                        className="shrink-0 rounded-md p-1 text-slate-300 opacity-0 transition hover:bg-blue-50 hover:text-blue-600 group-hover:opacity-100"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => deleteGroup(group.id)}
                        disabled={Number(group.promptCount || 0) > 0}
                        title={Number(group.promptCount || 0) > 0 ? '该分组下还有 Prompt，不能删除' : '删除分组'}
                        className="shrink-0 rounded-md p-1 text-slate-300 opacity-0 transition hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100 disabled:cursor-not-allowed disabled:text-slate-200 disabled:hover:bg-transparent"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    )}
                    {!collapsed && !isEditing && (
                    <div className="mt-1 space-y-1 border-l border-slate-100 pl-3">
                      {group.prompts.map((prompt) => (
                        <button
                          key={prompt.id}
                          onClick={() => selectPrompt(prompt)}
                          className={`w-full rounded-lg border px-3 py-2.5 text-left transition ${prompt.id === selectedId ? 'border-blue-300 bg-blue-50/60 ring-1 ring-blue-100' : 'border-transparent hover:border-slate-200 hover:bg-slate-50'}`}
                        >
                          <div className="flex items-center gap-2">
                            <span className={`truncate text-sm font-bold ${prompt.id === selectedId ? 'text-blue-700' : 'text-slate-900'}`}>{prompt.name}</span>
                          </div>
                          <p className="mt-0.5 line-clamp-1 text-xs text-slate-500">{prompt.description || '暂无描述'}</p>
                        </button>
                      ))}
                      {group.prompts.length === 0 && <div className="rounded-lg px-3 py-2 text-xs text-slate-400">该分组暂无 Prompt</div>}
                    </div>
                    )}
                  </div>
                  );
                })}
              </div>
            </aside>

            <section className="space-y-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <div className="mb-5 flex items-center justify-between">
                  <div>
                    <h2 className="text-xl font-bold">{selectedId ? name : '请选择或新建 Prompt'}</h2>
                    <p className="mt-1 text-sm text-slate-500">当前分组：{selectedGroup?.name || '-'}</p>
                  </div>
                  <div className="flex gap-2">
                    <button onClick={saveDraft} disabled={!selectedId} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40"><Save className="h-4 w-4" />保存 Prompt</button>
                    <button onClick={deletePrompt} disabled={!selectedId} className="rounded-xl border border-rose-200 px-3 py-2.5 text-rose-700 disabled:opacity-40"><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>

                <div className="grid gap-4 md:grid-cols-3">
                  <label className="text-sm font-bold">
                    所属分组
                    <select value={selectedGroupId} onChange={(e) => setSelectedGroupId(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2">
                      <option value="">请选择分组</option>
                      {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
                    </select>
                  </label>
                  <label className="text-sm font-bold">
                    名称
                    <input value={name} onChange={(e) => setName(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2" />
                  </label>
                  <label className="text-sm font-bold">
                    标签
                    <input value={tags} onChange={(e) => setTags(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2" placeholder="课堂,badcase" />
                  </label>
                </div>
                <label className="mt-4 block text-sm font-bold">
                  描述
                  <input value={description} onChange={(e) => setDescription(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2" />
                </label>
                <div className="mt-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold">System Prompt</span>
                    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-500">{systemPrompt.length} 字符</span>
                  </div>
                  <textarea value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} className="mt-2 h-80 w-full rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-sm leading-6 text-slate-900 focus:border-blue-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-100" />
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
          loading={confirmLoading}
          onConfirm={runConfirm}
          onCancel={() => { if (!confirmLoading) setConfirmState(null); }}
        />
      </section>
    </main>
  );
}
