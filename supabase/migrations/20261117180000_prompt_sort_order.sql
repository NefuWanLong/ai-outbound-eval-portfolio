-- Prompt 管理页自定义排序：为 Prompt 单元与版本增加 sort_order
--
-- 迁移内容：
-- 1. jotl97ayswo1_prompts.sort_order / jotl97ayswo1_prompt_versions.sort_order（integer default 0）
-- 2. 回填保留迁移前的展示顺序（单元：updated_at desc, created_at desc；版本：created_at asc, version_name asc）
-- 3. 回填由 schema_flags key='prompt_sort_order' 幂等保护——重跑不覆盖用户已调整的顺序
-- 4. 新增 Prompt / 版本由应用层负责写入 sort_order（单元置顶、版本追加末尾）

begin;

create table if not exists jotl97ayswo1_schema_flags (
  key text primary key,
  applied_at timestamptz not null default now()
);

alter table jotl97ayswo1_prompts
  add column if not exists sort_order integer not null default 0;

alter table jotl97ayswo1_prompt_versions
  add column if not exists sort_order integer not null default 0;

do $$
begin
  if exists (select 1 from jotl97ayswo1_schema_flags where key = 'prompt_sort_order') then
    return;
  end if;

  -- 单元：按迁移前列表顺序编号（updated_at desc, created_at desc）
  update jotl97ayswo1_prompts p
  set sort_order = s.ord
  from (
    select id, row_number() over (order by updated_at desc, created_at desc) - 1 as ord
    from jotl97ayswo1_prompts
  ) s
  where p.id = s.id;

  -- 版本：按迁移前版本 tag 顺序编号（created_at asc, version_name asc，按单元分组）
  update jotl97ayswo1_prompt_versions v
  set sort_order = s.ord
  from (
    select id,
           row_number() over (partition by prompt_id order by created_at asc, version_name asc) - 1 as ord
    from jotl97ayswo1_prompt_versions
  ) s
  where v.id = s.id;

  insert into jotl97ayswo1_schema_flags (key) values ('prompt_sort_order');
end $$;

commit;
