import { NextResponse } from 'next/server';
import { queryOne } from '@/lib/db';
import { hashPromptContent, mapPromptVersion, syncPromptDraft } from '@/lib/prompt-store';
import { guardAdmin } from '@/lib/current-user';

// 更新版本（名称/内容/备注）；内容变更后同步单元 draft 镜像
export async function PUT(request: Request, { params }: { params: Promise<{ id: string; vid: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id, vid } = await params;
  const body = await request.json();

  const existing = await queryOne<Record<string, unknown>>(
    'select * from jotl97ayswo1_prompt_versions where id = $1 and prompt_id = $2',
    [vid, id]
  );
  if (!existing) return NextResponse.json({ error: 'Prompt 版本 not found' }, { status: 404 });

  const systemPrompt = body.systemPrompt != null ? String(body.systemPrompt) : null;
  const version = await queryOne<Record<string, unknown>>(
    `update jotl97ayswo1_prompt_versions set
       version_name = coalesce($2, version_name),
       system_prompt = coalesce($3, system_prompt),
       note = $4,
       content_hash = coalesce($5, content_hash)
     where id = $1 returning *`,
    [
      vid,
      body.versionName ? String(body.versionName).trim() : null,
      systemPrompt,
      body.note != null ? String(body.note) : existing.note,
      systemPrompt != null ? hashPromptContent(systemPrompt) : null,
    ]
  );
  if (!version) return NextResponse.json({ error: 'Prompt 版本 not found' }, { status: 404 });

  await syncPromptDraft(id);
  return NextResponse.json({ version: mapPromptVersion(version) });
}

// 删除版本（运行记录保留，仅解除版本关联）；删除后同步单元 draft 镜像
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string; vid: string }> }) {
  const denied = await guardAdmin(request);
  if (denied) return denied;
  const { id, vid } = await params;

  const existing = await queryOne<Record<string, unknown>>(
    'select * from jotl97ayswo1_prompt_versions where id = $1 and prompt_id = $2',
    [vid, id]
  );
  if (!existing) return NextResponse.json({ error: 'Prompt 版本 not found' }, { status: 404 });

  const runCount = await queryOne<{ n: number }>(
    'select count(*)::int as n from jotl97ayswo1_evaluation_runs where prompt_version_id = $1',
    [vid]
  );
  await queryOne('delete from jotl97ayswo1_prompt_versions where id = $1 returning id', [vid]);
  await syncPromptDraft(id);
  return NextResponse.json({ success: true, detachedRuns: Number(runCount?.n || 0) });
}
