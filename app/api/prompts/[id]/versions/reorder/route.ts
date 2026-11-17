import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { reorderPromptVersions } from '@/lib/prompt-store';
import { guardAdmin } from '@/lib/current-user';

// Prompt 版本自定义排序：body = { ids: string[] }（该单元下目标顺序全量列表）
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  const { id } = await params;
  const unit = await queryOne<{ id: string }>('select id from jotl97ayswo1_prompts where id = $1', [id]);
  if (!unit) return NextResponse.json({ error: 'Prompt not found' }, { status: 404 });

  const body = await request.json().catch(() => ({}));
  const ids = Array.isArray(body.ids) ? body.ids.map(String).filter(Boolean) : [];
  if (ids.length === 0) return NextResponse.json({ error: 'ids is required' }, { status: 400 });

  try {
    await reorderPromptVersions(id, ids);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'reorder failed' }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
