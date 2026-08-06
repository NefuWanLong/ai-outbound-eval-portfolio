create table if not exists jotl97ayswo1_prompt_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into jotl97ayswo1_prompt_groups (name, description)
values ('知识类错误｜模型幻觉', '知识类错误与模型幻觉相关 Prompt 分组')
on conflict (name) do nothing;

alter table jotl97ayswo1_prompts
  add column if not exists group_id uuid references jotl97ayswo1_prompt_groups(id) on delete set null;

update jotl97ayswo1_prompts
set group_id = (select id from jotl97ayswo1_prompt_groups where name = '知识类错误｜模型幻觉' limit 1)
where group_id is null;

create index if not exists jotl97ayswo1_prompts_group_idx on jotl97ayswo1_prompts(group_id, updated_at desc);
