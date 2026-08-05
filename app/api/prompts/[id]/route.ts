import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { normalizeTags } from '@/lib/case-utils';

function mapPrompt(row: Record<string, unknown>) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    tags: row.tags || [],
    draftSystemPrompt: row.draft_system_prompt,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const prompt = await queryOne<Record<string, unknown>>('select * from jotl97ayswo1_prompts where id = $1', [id]);
  if (!prompt) return NextResponse.json({ error: 'Prompt not found' }, { status: 404 });
  return NextResponse.json({ prompt: mapPrompt(prompt) });
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await request.json();
  const prompt = await queryOne<Record<string, unknown>>(
    `update jotl97ayswo1_prompts set
      name = coalesce($2, name),
      description = $3,
      tags = $4,
      draft_system_prompt = coalesce($5, draft_system_prompt),
      updated_at = now()
     where id = $1 returning *`,
    [id, body.name ? String(body.name).trim() : null, body.description ? String(body.description) : null, normalizeTags(body.tags), body.draftSystemPrompt ?? body.systemPrompt]
  );
  if (!prompt) return NextResponse.json({ error: 'Prompt not found' }, { status: 404 });
  return NextResponse.json({ prompt: mapPrompt(prompt) });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await queryOne('delete from jotl97ayswo1_prompts where id = $1 returning id', [id]);
  return NextResponse.json({ success: true });
}
