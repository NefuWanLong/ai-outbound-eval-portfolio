import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { createOrReusePromptVersion } from '@/lib/run-utils';
import { normalizeTags } from '@/lib/case-utils';
import { guardAdmin, guardMember } from '@/lib/current-user';

function mapPrompt(row: Record<string, unknown>) {
  return {
    id: row.id,
    groupId: row.group_id || null,
    groupName: row.group_name || null,
    name: row.name,
    description: row.description,
    tags: row.tags || [],
    draftSystemPrompt: row.draft_system_prompt,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  const prompt = await queryOne<Record<string, unknown>>('select p.*, g.name as group_name from jotl97ayswo1_prompts p left join jotl97ayswo1_prompt_groups g on g.id = p.group_id where p.id = $1', [id]);
  if (!prompt) return NextResponse.json({ error: 'Prompt not found' }, { status: 404 });
  return NextResponse.json({ prompt: mapPrompt(prompt) });
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  const body = await request.json();
  const groupId = body.groupId === undefined ? null : body.groupId;
  const draftContent = body.draftSystemPrompt ?? body.systemPrompt;
  const prompt = await queryOne<Record<string, unknown>>(
    `update jotl97ayswo1_prompts set
      group_id = coalesce($2, group_id),
      name = coalesce($3, name),
      description = $4,
      tags = $5,
      draft_system_prompt = coalesce($6, draft_system_prompt),
      updated_at = now()
     where id = $1 returning *`,
    [id, groupId, body.name ? String(body.name).trim() : null, body.description ? String(body.description) : null, normalizeTags(body.tags), draftContent]
  );
  if (!prompt) return NextResponse.json({ error: 'Prompt not found' }, { status: 404 });

  // 保存即沉淀版本（内容哈希去重：内容不变不会产生新版本），供工作台版本切换与运行追溯
  if (draftContent != null && String(draftContent).trim()) {
    await createOrReusePromptVersion({
      promptId: id,
      systemPrompt: String(draftContent),
      note: '保存快照',
      versionType: 'manual',
    });
  }
  return NextResponse.json({ prompt: mapPrompt(prompt) });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  await queryOne('delete from jotl97ayswo1_prompts where id = $1 returning id', [id]);
  return NextResponse.json({ success: true });
}
