import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { fetchPromptUnitWithVersions } from '@/lib/prompt-store';
import { normalizeTags } from '@/lib/case-utils';
import { guardAdmin, guardMember } from '@/lib/current-user';

// Prompt 单元详情（含版本列表）
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  const prompt = await fetchPromptUnitWithVersions(id);
  if (!prompt) return NextResponse.json({ error: 'Prompt not found' }, { status: 404 });
  return NextResponse.json({ prompt });
}

// 更新 Prompt 单元信息（名称/描述/标签；版本内容在 versions 接口管理）
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  const body = await request.json();
  const prompt = await queryOne<Record<string, unknown>>(
    `update jotl97ayswo1_prompts set
      name = coalesce($2, name),
      description = $3,
      tags = $4,
      updated_at = now()
     where id = $1 returning *`,
    [id, body.name ? String(body.name).trim() : null, body.description != null ? String(body.description) : null, normalizeTags(body.tags)]
  );
  if (!prompt) return NextResponse.json({ error: 'Prompt not found' }, { status: 404 });
  return NextResponse.json({ prompt: await fetchPromptUnitWithVersions(id) });
}

// 删除 Prompt（级联删除其版本与相关运行记录）
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  const runCount = await queryOne<{ n: number }>(
    'select count(*)::int as n from jotl97ayswo1_evaluation_runs where prompt_id = $1',
    [id]
  );
  await queryOne('delete from jotl97ayswo1_prompts where id = $1 returning id', [id]);
  return NextResponse.json({ success: true, deletedRuns: Number(runCount?.n || 0) });
}
