'use client';

import { useEffect, useMemo, useState } from 'react';
import { AppSidebar } from '@/components/AppSidebar';
import { GitBranch, Plus, Save, Search, TerminalSquare, Trash2 } from 'lucide-react';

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
type Version = { id: string; versionName: string; systemPrompt: string; note: string | null; versionType: string; createdAt: string };

function Sidebar() { return <AppSidebar />; }

export default function PromptsPage() {
  const [groups, setGroups] = useState<PromptGroup[]>([]);
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [versions, setVersions] = useState<Version[]>([]);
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

  async function loadGroups(nextSelectedGroupId?: string) {
    const res = await fetch('/api/prompt-groups');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '加载 Prompt 分组失败');
    const list: PromptGroup[] = data.groups || [];
    setGroups(list);
    const candidate = nextSelectedGroupId || selectedGroupId || list[0]?.id || '';
    const nextId = list.some((group) => group.id === candidate) ? candidate : list[0]?.id || '';
    if (nextId) setSelectedGroupId(nextId);
    return list;
  }

  async function loadPrompts(nextSelectedId?: string) {
    const res = await fetch('/api/prompts');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '加载 Prompt 失败');
    const list: Prompt[] = data.prompts || [];
    setPrompts(list);
    const candidate = nextSelectedId || selectedId || list.find((item) => item.groupId === selectedGroupId)?.id || list[0]?.id || '';
    const target = list.find((item) => item.id === candidate) || list[0];
    if (target) selectPrompt(target);
  }

  async function refreshAll(nextSelectedPromptId?: string, nextSelectedGroupId?: string) {
    await loadGroups(nextSelectedGroupId);
    await loadPrompts(nextSelectedPromptId);
  }

  async function loadVersions(promptId: string) {
    const res = await fetch(`/api/prompts/${promptId}/versions`);
    const data = await res.json();
    if (res.ok) setVersions(data.versions || []);
  }

  function selectPrompt(prompt: Prompt) {
    setSelectedId(prompt.id);
    setSelectedGroupId(prompt.groupId || selectedGroupId);
    setName(prompt.name);
    setDescription(prompt.description || '');
    setTags((prompt.tags || []).join(', '));
    setSystemPrompt(prompt.draftSystemPrompt || '');
    loadVersions(prompt.id).catch((e) => setMessage(e.message));
  }

  useEffect(() => {
    refreshAll().catch((e) => setMessage(e.message));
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
    if (!window.confirm(`确认删除分组「${group.name}」？`)) return;

    const res = await fetch(`/api/prompt-groups/${groupId}`, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMessage(data.error || '删除分组失败');
      return;
    }

    setMessage('Prompt 分组已删除');
    if (selectedGroupId === groupId) setSelectedGroupId('');
    await refreshAll(selectedId, '');
  }

  async function createPrompt() {
    if (!selectedGroupId) {
      setMessage('请先选择或创建一个 Prompt 分组');
      return;
    }
    const res = await fetch('/api/prompts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ groupId: selectedGroupId, name: '新 Prompt', description: '', tags: [], systemPrompt: '请只输出 goodcase 或 badcase。' }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMessage(data.error || '创建失败');
      return;
    }
    setMessage('Prompt 已创建');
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
    if (res.ok) await refreshAll(selectedId, selectedGroupId);
  }

  async function saveVersion() {
    if (!selectedId) return;
    const versionName = window.prompt('版本名称', `v-${new Date().toISOString().slice(0, 10)}`) || '';
    if (!versionName) return;
    const res = await fetch(`/api/prompts/${selectedId}/versions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ versionName, systemPrompt, note: '手动保存版本' }),
    });
    const data = await res.json();
    setMessage(res.ok ? '版本已保存' : data.error || '保存版本失败');
    if (res.ok) await loadVersions(selectedId);
  }

  async function deletePrompt() {
    if (!selectedId || !window.confirm('确认删除这个 Prompt 及相关运行记录？')) return;
    const res = await fetch(`/api/prompts/${selectedId}`, { method: 'DELETE' });
    setMessage(res.ok ? 'Prompt 已删除' : '删除失败');
    setSelectedId('');
    setVersions([]);
    await refreshAll('', selectedGroupId);
  }

  return (
    <main className="flex min-h-screen bg-slate-100 text-slate-950">
      <Sidebar />
      <section className="min-w-0 flex-1">
        <header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-700"><TerminalSquare className="h-4 w-4" />Prompt Library</div>
              <h1 className="text-2xl font-bold tracking-tight">Prompt 管理</h1>
              <p className="mt-1 text-sm text-slate-500">先创建分组，再在分组内创建 Prompt、管理草稿和版本。</p>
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
              <div className="space-y-3">
                {groupedPrompts.map((group) => (
                  <div key={group.id} className={`rounded-2xl border p-3 ${group.id === selectedGroupId ? 'border-blue-200 bg-blue-50/40' : 'border-slate-200 bg-white'}`}>
                    <div className="mb-2 flex items-start justify-between gap-3">
                      <button onClick={() => setSelectedGroupId(group.id)} className="min-w-0 flex-1 text-left">
                        <span className="block truncate font-bold text-slate-900">{group.name}</span>
                        <span className="line-clamp-2 text-xs text-slate-500">{group.description || '暂无描述'}</span>
                      </button>
                      <div className="flex shrink-0 items-center gap-1">
                        <span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-bold text-slate-600">{group.prompts.length}</span>
                        <button
                          onClick={() => deleteGroup(group.id)}
                          disabled={Number(group.promptCount || 0) > 0}
                          title={Number(group.promptCount || 0) > 0 ? '该分组下还有 Prompt，不能删除' : '删除分组'}
                          className="rounded-lg border border-rose-100 p-1.5 text-rose-600 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:border-slate-100 disabled:text-slate-300 disabled:hover:bg-transparent"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="space-y-2">
                      {group.prompts.map((prompt) => (
                        <button
                          key={prompt.id}
                          onClick={() => selectPrompt(prompt)}
                          className={`w-full rounded-xl border p-3 text-left transition ${prompt.id === selectedId ? 'border-blue-300 bg-white shadow-sm' : 'border-slate-200 bg-white hover:border-blue-200'}`}
                        >
                          <h2 className="font-bold">{prompt.name}</h2>
                          <p className="mt-1 text-xs leading-5 text-slate-500">{prompt.description || '暂无描述'}</p>
                          <div className="mt-2 text-xs text-slate-500">{prompt.latestVersionName || '未保存版本'} · {prompt.versionCount || 0} versions</div>
                        </button>
                      ))}
                      {group.prompts.length === 0 && <div className="rounded-xl border border-dashed border-slate-200 bg-white p-3 text-xs text-slate-500">该分组暂无 Prompt</div>}
                    </div>
                  </div>
                ))}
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
                    <button onClick={saveVersion} disabled={!selectedId} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold disabled:opacity-40"><GitBranch className="h-4 w-4" />保存为新版本</button>
                    <button onClick={saveDraft} disabled={!selectedId} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40"><Save className="h-4 w-4" />保存草稿</button>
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
                <label className="mt-4 block text-sm font-bold">
                  systemprompt
                  <textarea value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} className="mt-2 h-80 w-full rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-sm leading-6 text-slate-100" />
                </label>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                <h2 className="mb-4 font-bold">版本记录</h2>
                <div className="overflow-hidden rounded-xl border border-slate-200">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                      <tr><th className="px-4 py-3">版本</th><th className="px-4 py-3">说明</th><th className="px-4 py-3">类型</th><th className="px-4 py-3">操作</th></tr>
                    </thead>
                    <tbody>
                      {versions.map((v) => (
                        <tr key={v.id} className="border-t border-slate-200">
                          <td className="px-4 py-3 font-bold">{v.versionName}</td>
                          <td className="px-4 py-3 text-slate-500">{v.note || '-'}</td>
                          <td className="px-4 py-3">{v.versionType}</td>
                          <td className="px-4 py-3"><button onClick={() => setSystemPrompt(v.systemPrompt)} className="rounded-lg border border-slate-200 px-2 py-1 text-xs font-bold">载入</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {versions.length === 0 && <div className="p-6 text-center text-sm text-slate-500">暂无版本</div>}
                </div>
              </div>
            </section>
          </section>
        </div>
      </section>
    </main>
  );
}
