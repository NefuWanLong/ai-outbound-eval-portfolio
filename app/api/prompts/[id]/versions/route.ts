import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { createPromptVersion, fetchPromptVersions } from '@/lib/prompt-store';
import { guardAdmin, guardMember } from '@/lib/current-user';

// 版本列表（默认只列显式版本；?includeSnapshots=1 时含 run_snapshot 隐藏版本）
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  const { searchParams } = new URL(request.url);
  const versions = await fetchPromptVersions(id, { includeSnapshots: searchParams.get('includeSnapshots') === '1' });
  return NextResponse.json({ versions });
}

// 新增版本（显式管理：不做内容哈希去重）
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  const body = await request.json();
  const versionName = String(body.versionName || '').trim();
  const systemPrompt = String(body.systemPrompt || '');
  if (!versionName) return NextResponse.json({ error: 'versionName is required' }, { status: 400 });
  if (!systemPrompt.trim()) return NextResponse.json({ error: 'systemPrompt is required' }, { status: 400 });

  const unit = await queryOne<{ id: string }>('select id from jotl97ayswo1_prompts where id = $1', [id]);
  if (!unit) return NextResponse.json({ error: 'Prompt not found' }, { status: 404 });

  const version = await createPromptVersion({
    promptId: id,
    versionName,
    systemPrompt,
    note: body.note ? String(body.note) : null,
  });
  return NextResponse.json({ version }, { status: 201 });
}
