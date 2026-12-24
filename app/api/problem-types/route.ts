import { NextResponse } from 'next/server';
import { queryOne, queryRows } from '@/lib/db';
import { guardAdmin, guardMember } from '@/lib/current-user';
import { isLocalMockMode, mockProblemTypes } from '@/lib/mock-data';

export async function GET(request: Request) {
  const denied = await guardMember(request);
  if (denied) return denied;

  if (isLocalMockMode()) return NextResponse.json({ problemTypes: mockProblemTypes });

  const rows = await queryRows<Record<string, unknown>>(
    `select * from jotl97ayswo1_problem_type_dict order by sort_order asc, code asc`
  );
  return NextResponse.json({
    problemTypes: rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      display: row.display,
      sortOrder: row.sort_order,
      enabled: row.enabled,
      createdAt: row.created_at,
    })),
  });
}

export async function POST(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const body = await request.json();

  const code = String(body.code || '').trim();
  const name = String(body.name || '').trim();
  const display = String(body.display || '').trim() || `${code}｜${name}`;
  const sortOrder = Number(body.sortOrder || 0);

  if (!code || !name) return NextResponse.json({ error: 'code and name are required' }, { status: 400 });

  const existing = await queryOne<Record<string, unknown>>(
    `select * from jotl97ayswo1_problem_type_dict where code = $1`, [code]
  );
  if (existing) return NextResponse.json({ error: `code "${code}" already exists` }, { status: 409 });

  const row = await queryOne<Record<string, unknown>>(
    `insert into jotl97ayswo1_problem_type_dict (code, name, display, sort_order) values ($1, $2, $3, $4) returning *`,
    [code, name, display, sortOrder]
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
  }, { status: 201 });
}
