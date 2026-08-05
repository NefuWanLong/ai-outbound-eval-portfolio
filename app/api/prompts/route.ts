import { NextResponse } from 'next/server';
import { queryOne, queryRows } from '@/lib/db';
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
    versionCount: Number(row.version_count || 0),
    latestVersionName: row.latest_version_name || null,
    latestVersionSystemPrompt: row.latest_version_system_prompt || null,
  };
}

export async function GET() {
  const rows = await queryRows<Record<string, unknown>>(
    `select p.*, count(v.id)::int as version_count,
      (array_agg(v.version_name order by v.created_at desc) filter (where v.id is not null))[1] as latest_version_name,
      (array_agg(v.system_prompt order by v.created_at desc) filter (where v.id is not null))[1] as latest_version_system_prompt
     from jotl97ayswo1_prompts p
     left join jotl97ayswo1_prompt_versions v on v.prompt_id = p.id
     group by p.id
     order by p.updated_at desc`
  );
  return NextResponse.json({ prompts: rows.map(mapPrompt) });
}

export async function POST(request: Request) {
  const body = await request.json();
  const name = String(body.name || '').trim();
  if (!name) return NextResponse.json({ error: 'name is required' }, { status: 400 });

  const systemPrompt = String(body.systemPrompt ?? body.draftSystemPrompt ?? '');
  const prompt = await queryOne<Record<string, unknown>>(
    `insert into jotl97ayswo1_prompts (name, description, tags, draft_system_prompt)
     values ($1,$2,$3,$4) returning *`,
    [name, body.description ? String(body.description) : null, normalizeTags(body.tags), systemPrompt]
  );
  return NextResponse.json({ prompt: mapPrompt(prompt || {}) }, { status: 201 });
}
