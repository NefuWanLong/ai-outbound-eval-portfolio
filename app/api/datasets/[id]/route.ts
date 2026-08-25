import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { normalizeTags } from '@/lib/case-utils';
import { guardAdmin, guardMember } from '@/lib/current-user';

function mapDataset(row: Record<string, unknown>) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    tags: row.tags || [],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const { id } = await params;
  const dataset = await queryOne<Record<string, unknown>>('select * from jotl97ayswo1_datasets where id = $1', [id]);
  if (!dataset) return NextResponse.json({ error: 'Dataset not found' }, { status: 404 });
  return NextResponse.json({ dataset: mapDataset(dataset) });
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  const body = await request.json();
  const dataset = await queryOne<Record<string, unknown>>(
    `update jotl97ayswo1_datasets set name = coalesce($2, name), description = $3, tags = $4, updated_at = now() where id = $1 returning *`,
    [id, body.name ? String(body.name).trim() : null, body.description ? String(body.description) : null, normalizeTags(body.tags)]
  );
  if (!dataset) return NextResponse.json({ error: 'Dataset not found' }, { status: 404 });
  return NextResponse.json({ dataset: mapDataset(dataset) });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  await queryOne('delete from jotl97ayswo1_datasets where id = $1 returning id', [id]);
  return NextResponse.json({ success: true });
}
