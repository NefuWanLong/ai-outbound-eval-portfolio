'use client';

import { useEffect, useState } from 'react';
import { BarChart3, FileText, GitBranch, Plus, Save, Search, Tags, TerminalSquare, Trash2 } from 'lucide-react';

type Prompt = { id: string; name: string; description: string | null; tags: string[]; draftSystemPrompt: string; latestVersionName?: string | null; versionCount?: number };
type Version = { id: string; versionName: string; systemPrompt: string; note: string | null; versionType: string; createdAt: string };

function Sidebar() { return <aside className="hidden min-h-screen w-64 shrink-0 border-r border-slate-800 bg-slate-950 px-4 py-5 text-slate-300 lg:block"><div className="mb-8 flex items-center gap-3 px-2"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600 text-sm font-black text-white">PE</div><div><div className="text-sm font-bold text-white">PromptEval</div><div className="text-xs text-slate-500">Regression Console</div></div></div><nav className="space-y-1"><a href="/workbench" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-400 hover:bg-slate-900 hover:text-white"><TerminalSquare className="h-4 w-4" />评测工作台</a><a href="/prompts" className="flex items-center gap-3 rounded-xl bg-blue-600 px-3 py-2.5 text-sm font-semibold text-white"><FileText className="h-4 w-4" />Prompt 管理</a><a href="/datasets" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-400 hover:bg-slate-900 hover:text-white"><Tags className="h-4 w-4" />Dataset 管理</a><a href="/runs" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold text-slate-400 hover:bg-slate-900 hover:text-white"><BarChart3 className="h-4 w-4" />运行结果</a></nav></aside>; }

export default function PromptsPage() {
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [versions, setVersions] = useState<Version[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [search, setSearch] = useState('');
  const [message, setMessage] = useState('');

  async function loadPrompts(nextSelectedId?: string) {
    const res = await fetch('/api/prompts');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '加载 Prompt 失败');
    setPrompts(data.prompts || []);
    const id = nextSelectedId || selectedId || data.prompts?.[0]?.id || '';
    const target = (data.prompts || []).find((p: Prompt) => p.id === id) || data.prompts?.[0];
    if (target) selectPrompt(target);
  }

  async function loadVersions(promptId: string) {
    const res = await fetch(`/api/prompts/${promptId}/versions`);
    const data = await res.json();
    if (res.ok) setVersions(data.versions || []);
  }

  function selectPrompt(prompt: Prompt) {
    setSelectedId(prompt.id); setName(prompt.name); setDescription(prompt.description || ''); setTags((prompt.tags || []).join(', ')); setSystemPrompt(prompt.draftSystemPrompt || ''); loadVersions(prompt.id).catch((e) => setMessage(e.message));
  }

  useEffect(() => { loadPrompts().catch((e) => setMessage(e.message)); }, []);

  async function createPrompt() {
    const res = await fetch('/api/prompts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: '新 Prompt', description: '', tags: [], systemPrompt: '请只输出 goodcase 或 badcase。' }) });
    const data = await res.json();
    if (!res.ok) { setMessage(data.error || '创建失败'); return; }
    setMessage('Prompt 已创建'); await loadPrompts(data.prompt.id);
  }

  async function saveDraft() {
    if (!selectedId) return;
    const res = await fetch(`/api/prompts/${selectedId}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, description, tags, draftSystemPrompt: systemPrompt }) });
    const data = await res.json();
    setMessage(res.ok ? '草稿已保存' : data.error || '保存失败');
    if (res.ok) await loadPrompts(selectedId);
  }

  async function saveVersion() {
    if (!selectedId) return;
    const versionName = window.prompt('版本名称', `v-${new Date().toISOString().slice(0, 10)}`) || '';
    if (!versionName) return;
    const res = await fetch(`/api/prompts/${selectedId}/versions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ versionName, systemPrompt, note: '手动保存版本' }) });
    const data = await res.json();
    setMessage(res.ok ? '版本已保存' : data.error || '保存版本失败');
    if (res.ok) await loadVersions(selectedId);
  }

  async function deletePrompt() {
    if (!selectedId || !window.confirm('确认删除这个 Prompt 及相关运行记录？')) return;
    const res = await fetch(`/api/prompts/${selectedId}`, { method: 'DELETE' });
    setMessage(res.ok ? 'Prompt 已删除' : '删除失败'); setSelectedId(''); setVersions([]); await loadPrompts('');
  }

  const filtered = prompts.filter((p) => `${p.name} ${p.description || ''} ${(p.tags || []).join(' ')}`.toLowerCase().includes(search.toLowerCase()));

  return <main className="flex min-h-screen bg-slate-100 text-slate-950"><Sidebar /><section className="min-w-0 flex-1"><header className="border-b border-slate-200 bg-white px-5 py-4 md:px-8"><div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between"><div><div className="mb-1 flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-blue-700"><TerminalSquare className="h-4 w-4" />Prompt Library</div><h1 className="text-2xl font-bold tracking-tight">Prompt 管理</h1><p className="mt-1 text-sm text-slate-500">管理 systemprompt、标签、草稿和版本。</p></div><div className="flex gap-2"><a href="/workbench" className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-bold text-slate-700">返回工作台</a><button onClick={createPrompt} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white"><Plus className="h-4 w-4" />新建 Prompt</button></div></div></header><div className="px-5 py-5 md:px-8">{message && <div className="mb-4 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold">{message}</div>}<section className="grid gap-5 xl:grid-cols-[390px_1fr]"><aside className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="mb-4 flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500"><Search className="h-4 w-4" /><input value={search} onChange={(e) => setSearch(e.target.value)} className="w-full bg-transparent outline-none" placeholder="搜索 Prompt" /></div><div className="space-y-3">{filtered.map((prompt) => <button key={prompt.id} onClick={() => selectPrompt(prompt)} className={`w-full rounded-xl border p-4 text-left transition ${prompt.id === selectedId ? 'border-blue-300 bg-blue-50' : 'border-slate-200 bg-white hover:border-blue-200'}`}><h2 className="font-bold">{prompt.name}</h2><p className="mt-1 text-xs leading-5 text-slate-500">{prompt.description || '暂无描述'}</p><div className="mt-3 flex flex-wrap gap-1.5">{(prompt.tags || []).map((tag) => <span key={tag} className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">{tag}</span>)}</div><div className="mt-3 text-xs text-slate-500">{prompt.latestVersionName || '未保存版本'} · {prompt.versionCount || 0} versions</div></button>)}</div></aside><section className="space-y-5"><div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="mb-5 flex items-center justify-between"><h2 className="text-xl font-bold">{selectedId ? name : '请选择或新建 Prompt'}</h2><div className="flex gap-2"><button onClick={saveVersion} disabled={!selectedId} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold disabled:opacity-40"><GitBranch className="h-4 w-4" />保存为新版本</button><button onClick={saveDraft} disabled={!selectedId} className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40"><Save className="h-4 w-4" />保存草稿</button><button onClick={deletePrompt} disabled={!selectedId} className="rounded-xl border border-rose-200 px-3 py-2.5 text-rose-700 disabled:opacity-40"><Trash2 className="h-4 w-4" /></button></div></div><div className="grid gap-4 md:grid-cols-2"><label className="text-sm font-bold">名称<input value={name} onChange={(e) => setName(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2" /></label><label className="text-sm font-bold">标签<input value={tags} onChange={(e) => setTags(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2" placeholder="课堂,badcase" /></label></div><label className="mt-4 block text-sm font-bold">描述<input value={description} onChange={(e) => setDescription(e.target.value)} className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2" /></label><label className="mt-4 block text-sm font-bold">systemprompt<textarea value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} className="mt-2 h-80 w-full rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-sm leading-6 text-slate-100" /></label></div><div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="mb-4 font-bold">版本记录</h2><div className="overflow-hidden rounded-xl border border-slate-200"><table className="w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-4 py-3">版本</th><th className="px-4 py-3">说明</th><th className="px-4 py-3">类型</th><th className="px-4 py-3">操作</th></tr></thead><tbody>{versions.map((v) => <tr key={v.id} className="border-t border-slate-200"><td className="px-4 py-3 font-bold">{v.versionName}</td><td className="px-4 py-3 text-slate-500">{v.note || '-'}</td><td className="px-4 py-3">{v.versionType}</td><td className="px-4 py-3"><button onClick={() => setSystemPrompt(v.systemPrompt)} className="rounded-lg border border-slate-200 px-2 py-1 text-xs font-bold">载入</button></td></tr>)}</tbody></table>{versions.length === 0 && <div className="p-6 text-center text-sm text-slate-500">暂无版本</div>}</div></div></section></section></div></section></main>;
}
