import { NextResponse } from 'next/server';
import { queryRows } from '@/lib/db';
import { createOrReusePromptVersion } from '@/lib/run-utils';
import { guardAdmin, guardMember } from '@/lib/current-user';

function mapVersion(row: Record<string, unknown>) {
  return {
    id: row.id,
    promptId: row.prompt_id,
    versionName: row.version_name,
    systemPrompt: row.system_prompt,
    note: row.note,
    versionType: row.version_type,
    contentHash: row.content_hash,
    createdAt: row.created_at,
  };
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  const rows = await queryRows<Record<string, unknown>>(
    'select * from jotl97ayswo1_prompt_versions where prompt_id = $1 order by created_at desc',
    [id]
  );
  return NextResponse.json({ versions: rows.map(mapVersion) });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  const body = await request.json();
  const systemPrompt = String(body.systemPrompt || '').trim();
  if (!systemPrompt) return NextResponse.json({ error: 'systemPrompt is required' }, { status: 400 });

  const versionId = await createOrReusePromptVersion({
    promptId: id,
    systemPrompt,
    versionName: body.versionName ? String(body.versionName) : undefined,
    note: body.note ? String(body.note) : undefined,
    versionType: 'manual',
  });
  const rows = await queryRows<Record<string, unknown>>('select * from jotl97ayswo1_prompt_versions where id = $1', [versionId]);
  return NextResponse.json({ version: mapVersion(rows[0]) }, { status: 201 });
}
