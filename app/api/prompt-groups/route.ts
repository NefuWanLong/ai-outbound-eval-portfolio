import { NextResponse } from 'next/server';
import { queryOne, queryRows } from '@/lib/db';
import { guardAdmin, guardMember } from '@/lib/current-user';

function mapGroup(row: Record<string, unknown>) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    promptCount: Number(row.prompt_count || 0),
  };
}

export async function GET(request: Request) {
  const denied = await guardMember(request);
  if (denied) return denied;

  const rows = await queryRows<Record<string, unknown>>(
    `select g.*, count(p.id)::int as prompt_count
     from jotl97ayswo1_prompt_groups g
     left join jotl97ayswo1_prompts p on p.group_id = g.id
     group by g.id
     order by g.created_at asc, g.name asc`
  );
  return NextResponse.json({ groups: rows.map(mapGroup) });
}

export async function POST(request: Request) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const body = await request.json();
  const name = String(body.name || '').trim();
  if (!name) return NextResponse.json({ error: 'name is required' }, { status: 400 });
  const group = await queryOne<Record<string, unknown>>(
    `insert into jotl97ayswo1_prompt_groups (name, description)
     values ($1, $2)
     returning *`,
    [name, body.description ? String(body.description).trim() : null]
  );
  if (!group) return NextResponse.json({ error: 'Failed to create prompt group' }, { status: 500 });
  return NextResponse.json({ group: mapGroup(group) }, { status: 201 });
}
