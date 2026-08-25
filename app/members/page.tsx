'use client';

import { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, UserPlus, Users, Trash2, Loader2, RefreshCcw } from 'lucide-react';
import { AppSidebar } from '@/components/AppSidebar';
import { useCurrentUser } from '@/lib/use-current-user';

type Member = {
  userId: string;
  displayName: string | null;
  role: 'admin' | 'visitor';
  addedBy: string | null;
  createdAt?: string;
};

export default function MembersPage() {
  const { loading: meLoading, isAdmin, member: me } = useCurrentUser();
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 添加成员表单
  const [newUserId, setNewUserId] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newRole, setNewRole] = useState<'admin' | 'visitor'>('visitor');
  const [submitting, setSubmitting] = useState(false);

  const loadMembers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/members');
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || '加载成员失败');
      }
      setMembers(data.members || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : '加载成员失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!meLoading && isAdmin) {
      void loadMembers();
    } else if (!meLoading) {
      setLoading(false);
    }
  }, [meLoading, isAdmin, loadMembers]);

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    const userId = newUserId.trim();
    if (!userId) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, role: newRole, displayName: newDisplayName.trim() || undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || '添加成员失败');
      }
      setNewUserId('');
      setNewDisplayName('');
      setNewRole('visitor');
      await loadMembers();
    } catch (e) {
      setError(e instanceof Error ? e.message : '添加成员失败');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleChangeRole(userId: string, role: 'admin' | 'visitor') {
    setError(null);
    try {
      const res = await fetch(`/api/members/${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || '修改角色失败');
      }
      await loadMembers();
    } catch (e) {
      setError(e instanceof Error ? e.message : '修改角色失败');
    }
  }

  async function handleRemove(userId: string) {
    if (!window.confirm(`确定移除成员 ${userId} 吗？`)) return;
    setError(null);
    try {
      const res = await fetch(`/api/members/${encodeURIComponent(userId)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || '移除成员失败');
      }
      await loadMembers();
    } catch (e) {
      setError(e instanceof Error ? e.message : '移除成员失败');
    }
  }

  return (
    <div className="flex min-h-screen bg-slate-50">
      <AppSidebar />
      <main className="flex-1 px-6 py-6 lg:px-10">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="flex items-center gap-2 text-xl font-black text-slate-900">
              <Users className="h-5 w-5 text-blue-600" /> 成员管理
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              管理员可添加访客与管理员，通过 userid 校验身份。访客只读，管理员可执行所有写操作。
            </p>
          </div>
          {isAdmin ? (
            <button
              onClick={() => void loadMembers()}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50"
            >
              <RefreshCcw className="h-4 w-4" /> 刷新
            </button>
          ) : null}
        </header>

        {meLoading ? (
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" /> 加载中…
          </div>
        ) : !isAdmin ? (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-6 text-sm text-amber-800">
            <div className="flex items-center gap-2 font-semibold">
              <ShieldCheck className="h-4 w-4" /> 仅管理员可访问成员管理
            </div>
            <p className="mt-2 text-amber-700">
              你当前的角色是「{me?.role === 'visitor' ? '访客' : '未登记'}」，只有管理员可以添加或管理成员。如需权限，请联系现有管理员。
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            {error ? (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>
            ) : null}

            {/* 添加成员 */}
            <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <h2 className="mb-4 flex items-center gap-2 text-sm font-bold text-slate-900">
                <UserPlus className="h-4 w-4 text-blue-600" /> 添加成员
              </h2>
              <form onSubmit={handleAdd} className="flex flex-wrap items-end gap-3">
                <label className="flex flex-col gap-1 text-xs font-semibold text-slate-500">
                  userid
                  <input
                    value={newUserId}
                    onChange={(e) => setNewUserId(e.target.value)}
                    placeholder="用户 userid"
                    className="w-48 rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-800 focus:border-blue-400 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold text-slate-500">
                  展示名（可选）
                  <input
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                    placeholder="姓名"
                    className="w-40 rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-800 focus:border-blue-400 focus:outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs font-semibold text-slate-500">
                  角色
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as 'admin' | 'visitor')}
                    className="w-32 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 focus:border-blue-400 focus:outline-none"
                  >
                    <option value="visitor">访客</option>
                    <option value="admin">管理员</option>
                  </select>
                </label>
                <button
                  type="submit"
                  disabled={submitting || !newUserId.trim()}
                  className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
                  添加
                </button>
              </form>
            </section>

            {/* 成员列表 */}
            <section className="rounded-2xl border border-slate-200 bg-white shadow-sm">
              <div className="border-b border-slate-100 px-5 py-3 text-sm font-bold text-slate-900">
                成员列表 {loading ? '' : `（${members.length}）`}
              </div>
              {loading ? (
                <div className="flex items-center gap-2 px-5 py-6 text-sm text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" /> 加载中…
                </div>
              ) : members.length === 0 ? (
                <div className="px-5 py-6 text-sm text-slate-500">暂无成员。</div>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-xs font-semibold uppercase tracking-wide text-slate-400">
                      <th className="px-5 py-3">userid</th>
                      <th className="px-5 py-3">展示名</th>
                      <th className="px-5 py-3">角色</th>
                      <th className="px-5 py-3">添加人</th>
                      <th className="px-5 py-3 text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {members.map((m) => {
                      const isSelf = me?.userId === m.userId;
                      return (
                        <tr key={m.userId} className="border-b border-slate-50 last:border-0">
                          <td className="px-5 py-3 font-mono text-slate-800">{m.userId}</td>
                          <td className="px-5 py-3 text-slate-700">{m.displayName || '—'}</td>
                          <td className="px-5 py-3">
                            <span
                              className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ${
                                m.role === 'admin'
                                  ? 'bg-blue-100 text-blue-700'
                                  : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {m.role === 'admin' ? '管理员' : '访客'}
                            </span>
                          </td>
                          <td className="px-5 py-3 text-slate-500">{m.addedBy || '—'}</td>
                          <td className="px-5 py-3">
                            <div className="flex items-center justify-end gap-2">
                              <select
                                value={m.role}
                                onChange={(e) => handleChangeRole(m.userId, e.target.value as 'admin' | 'visitor')}
                                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-700 focus:border-blue-400 focus:outline-none"
                              >
                                <option value="visitor">访客</option>
                                <option value="admin">管理员</option>
                              </select>
                              <button
                                onClick={() => handleRemove(m.userId)}
                                disabled={isSelf}
                                title={isSelf ? '不能移除自己' : '移除成员'}
                                className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2 py-1 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <Trash2 className="h-3.5 w-3.5" /> 移除
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
