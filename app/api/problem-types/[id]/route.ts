import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { guardAdmin } from '@/lib/current-user';

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  const body = await request.json();

  const existing = await queryOne<Record<string, unknown>>(
    `select * from jotl97ayswo1_problem_type_dict where id = $1`, [id]
  );
  if (!existing) return NextResponse.json({ error: 'Problem type not found' }, { status: 404 });

  const code = body.code !== undefined ? String(body.code).trim() : existing.code;
  const name = body.name !== undefined ? String(body.name).trim() : existing.name;
  const display = body.display !== undefined ? String(body.display).trim() : existing.display;
  const sortOrder = body.sortOrder !== undefined ? Number(body.sortOrder) : existing.sort_order;
  const enabled = body.enabled !== undefined ? Boolean(body.enabled) : existing.enabled;

  const row = await queryOne<Record<string, unknown>>(
    `update jotl97ayswo1_problem_type_dict set code = $2, name = $3, display = $4, sort_order = $5, enabled = $6 where id = $1 returning *`,
    [id, code, name, display, sortOrder, enabled]
  );

  return NextResponse.json({
    problemType: {
      id: row?.id,
      code: row?.code,
      name: row?.name,
      display: row?.display,
      sortOrder: row?.sort_order,
      enabled: row?.enabled,
      createdAt: row?.created_at,
    },
  });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  const deleted = await queryOne(`delete from jotl97ayswo1_problem_type_dict where id = $1 returning id`, [id]);
  if (!deleted) return NextResponse.json({ error: 'Problem type not found' }, { status: 404 });
  return NextResponse.json({ success: true });
}
