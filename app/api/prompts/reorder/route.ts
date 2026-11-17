import { NextResponse } from 'next/server';
import { reorderPromptUnits } from '@/lib/prompt-store';
import { guardAdmin } from '@/lib/current-user';

// Prompt 单元自定义排序：body = { ids: string[] }（目标顺序全量列表）
export async function PUT(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;

  const body = await request.json().catch(() => ({}));
  const ids = Array.isArray(body.ids) ? body.ids.map(String).filter(Boolean) : [];
  if (ids.length === 0) return NextResponse.json({ error: 'ids is required' }, { status: 400 });

  try {
    await reorderPromptUnits(ids);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'reorder failed' }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
