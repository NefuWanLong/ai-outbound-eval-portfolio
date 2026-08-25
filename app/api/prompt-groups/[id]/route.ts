import { NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';
import { guardAdmin } from '@/lib/current-user';

export async function PUT(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  if (!id) return NextResponse.json({ error: 'group id is required' }, { status: 400 });

  const body = await request.json();
  const name = String(body.name || '').trim();
  if (!name) return NextResponse.json({ error: '分组名称不能为空' }, { status: 400 });

  const existing = await queryOne<Record<string, unknown>>(
    `select id from jotl97ayswo1_prompt_groups where id = $1`,
    [id]
  );
  if (!existing) {
    return NextResponse.json({ error: 'Prompt 分组不存在' }, { status: 404 });
  }

  let group: Record<string, unknown> | null;
  try {
    group = await queryOne<Record<string, unknown>>(
      `update jotl97ayswo1_prompt_groups
       set name = $1, description = $2, updated_at = now()
       where id = $3
       returning *`,
      [name, body.description ? String(body.description).trim() : null, id]
    );
  } catch (error) {
    if (error && typeof error === 'object' && (error as { code?: string }).code === '23505') {
      return NextResponse.json({ error: '已存在同名分组，请换一个名称' }, { status: 409 });
    }
    throw error;
  }
  if (!group) return NextResponse.json({ error: '更新分组失败' }, { status: 500 });

  return NextResponse.json({
    group: {
      id: group.id,
      name: group.name,
      description: group.description,
      createdAt: group.created_at,
      updatedAt: group.updated_at,
    },
  });
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id } = await params;
  if (!id) return NextResponse.json({ error: 'group id is required' }, { status: 400 });

  const group = await queryOne<Record<string, unknown>>(
    `select g.id, g.name, count(p.id)::int as prompt_count
     from jotl97ayswo1_prompt_groups g
     left join jotl97ayswo1_prompts p on p.group_id = g.id
     where g.id = $1
     group by g.id`,
    [id]
  );

  if (!group) {
    return NextResponse.json({ error: 'Prompt 分组不存在' }, { status: 404 });
  }

  const promptCount = Number(group.prompt_count || 0);
  if (promptCount > 0) {
    return NextResponse.json(
      {
        error: `该分组下还有 ${promptCount} 个 Prompt，请先移动或删除组内 Prompt 后再删除分组。`,
        promptCount,
      },
      { status: 409 }
    );
  }

  await query(`delete from jotl97ayswo1_prompt_groups where id = $1`, [id]);
  return NextResponse.json({ success: true });
}
