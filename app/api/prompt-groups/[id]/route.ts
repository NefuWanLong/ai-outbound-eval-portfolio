import { NextResponse } from 'next/server';
import { query, queryOne } from '@/lib/db';

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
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
