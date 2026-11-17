-- Prompt 数据模型重构：以 Prompt 为单位、内置版本管理
--
-- 旧结构：prompt_groups（分组，如「05｜死循环」）→ prompts（组下「1.0」「2.0」等）→ prompt_versions（保存自动快照）
-- 新结构：prompts（Prompt 单元 = 原分组）→ prompt_versions（显式版本 = 原组下 prompts）
--
-- 迁移内容：
-- 1. 每个分组升格为一条 prompts 单元记录（name/描述/tags/draft 镜像取自组下最新子项）
-- 2. 组下每条旧 prompt 降为其单元下的一条 manual 版本（version_name = 旧 name，内容 = 旧 draft）
-- 3. 旧自动快照升格为同单元下 run_snapshot 隐藏版本（保留运行记录的内容追溯，UI 不展示）
-- 4. evaluation_runs：prompt_id 重映射到单元、prompt_version_id 指向对应版本；generator_prompt_id 重映射到单元，
--    并新增 generator_prompt_version_id 记录生成 Prompt 的版本
-- 5. 放开 prompt_versions 的 (prompt_id, content_hash) 唯一约束（版本显式管理，不再按内容哈希去重）
-- 6. 无分组的孤儿旧 prompt 各自升格为独立单元 + 一个同名版本
-- 7. 清空旧分组表（表结构保留，兼容既有 join）；完成后写入 schema_flags 幂等标记

begin;

create table if not exists jotl97ayswo1_schema_flags (
  key text primary key,
  applied_at timestamptz not null default now()
);

-- 版本显式管理：允许不同版本内容相同
alter table jotl97ayswo1_prompt_versions
  drop constraint if exists jotl97ayswo1_prompt_versions_prompt_id_content_hash_key;

-- 生成模型 Prompt 版本追溯
alter table jotl97ayswo1_evaluation_runs
  add column if not exists generator_prompt_version_id uuid references jotl97ayswo1_prompt_versions(id) on delete set null;

do $$
declare
  v_old_ids uuid[];
  v_group record;
  v_old record;
  v_snap record;
  v_unit_id uuid;
  v_version_id uuid;
  v_new_snapshot_id uuid;
  v_draft text;
  v_tags text[];
begin
  if exists (select 1 from jotl97ayswo1_schema_flags where key = 'prompt_unit_version_refactor') then
    return;
  end if;

  select coalesce(array_agg(id), '{}') into v_old_ids from jotl97ayswo1_prompts;

  -- A. 分组 → Prompt 单元
  for v_group in select * from jotl97ayswo1_prompt_groups order by created_at loop
    select
      coalesce((
        select draft_system_prompt from jotl97ayswo1_prompts
        where group_id = v_group.id and id = any(v_old_ids)
        order by updated_at desc, created_at desc limit 1), ''),
      coalesce((
        select array_agg(distinct t) from jotl97ayswo1_prompts p, unnest(coalesce(p.tags, '{}')) t
        where p.group_id = v_group.id and p.id = any(v_old_ids)), '{}')
    into v_draft, v_tags;

    -- group_id 暂存旧组 id 作为映射键，末尾统一置空
    insert into jotl97ayswo1_prompts (group_id, name, description, tags, draft_system_prompt)
    values (v_group.id, v_group.name, v_group.description, v_tags, v_draft)
    returning id into v_unit_id;

    -- 组下旧 prompts → manual 版本
    for v_old in select * from jotl97ayswo1_prompts
      where group_id = v_group.id and id = any(v_old_ids) order by created_at loop

      insert into jotl97ayswo1_prompt_versions (prompt_id, version_name, system_prompt, note, version_type, content_hash)
      values (v_unit_id, v_old.name, coalesce(v_old.draft_system_prompt, ''), v_old.description, 'manual',
              encode(sha256((v_old.id::text || coalesce(v_old.draft_system_prompt, ''))::bytea), 'hex'))
      returning id into v_version_id;

      -- 无版本快照的 run：挂到该 manual 版本
      update jotl97ayswo1_evaluation_runs
        set prompt_id = v_unit_id, prompt_version_id = v_version_id
        where prompt_id = v_old.id and prompt_version_id is null;

      -- 有版本快照的 run：先换 prompt_id，prompt_version_id 在下面按快照映射改写
      update jotl97ayswo1_evaluation_runs
        set prompt_id = v_unit_id
        where prompt_id = v_old.id and prompt_version_id is not null;

      -- 生成 Prompt 重映射到单元 + 版本
      update jotl97ayswo1_evaluation_runs
        set generator_prompt_id = v_unit_id, generator_prompt_version_id = v_version_id
        where generator_prompt_id = v_old.id;

      -- 旧自动快照 → run_snapshot 隐藏版本（内容原样保留，运行记录重指）
      for v_snap in select * from jotl97ayswo1_prompt_versions where prompt_id = v_old.id loop
        insert into jotl97ayswo1_prompt_versions (prompt_id, version_name, system_prompt, note, version_type, content_hash)
        values (v_unit_id, v_snap.version_name, v_snap.system_prompt, v_snap.note, 'run_snapshot',
                encode(sha256((v_snap.id::text || v_snap.system_prompt)::bytea), 'hex'))
        returning id into v_new_snapshot_id;

        update jotl97ayswo1_evaluation_runs
          set prompt_version_id = v_new_snapshot_id
          where prompt_version_id = v_snap.id;
      end loop;
    end loop;
  end loop;

  -- B. 孤儿旧 prompt（无分组）→ 独立单元 + 同名版本
  for v_old in select * from jotl97ayswo1_prompts where id = any(v_old_ids) and group_id is null loop
    insert into jotl97ayswo1_prompts (group_id, name, description, tags, draft_system_prompt)
    values (null, v_old.name, v_old.description, coalesce(v_old.tags, '{}'), coalesce(v_old.draft_system_prompt, ''))
    returning id into v_unit_id;

    insert into jotl97ayswo1_prompt_versions (prompt_id, version_name, system_prompt, note, version_type, content_hash)
    values (v_unit_id, v_old.name, coalesce(v_old.draft_system_prompt, ''), v_old.description, 'manual',
            encode(sha256((v_old.id::text || coalesce(v_old.draft_system_prompt, ''))::bytea), 'hex'))
    returning id into v_version_id;

    update jotl97ayswo1_evaluation_runs
      set prompt_id = v_unit_id, prompt_version_id = v_version_id
      where prompt_id = v_old.id and prompt_version_id is null;

    update jotl97ayswo1_evaluation_runs
      set prompt_id = v_unit_id
      where prompt_id = v_old.id and prompt_version_id is not null;

    update jotl97ayswo1_evaluation_runs
      set generator_prompt_id = v_unit_id, generator_prompt_version_id = v_version_id
      where generator_prompt_id = v_old.id;

    for v_snap in select * from jotl97ayswo1_prompt_versions where prompt_id = v_old.id loop
      insert into jotl97ayswo1_prompt_versions (prompt_id, version_name, system_prompt, note, version_type, content_hash)
      values (v_unit_id, v_snap.version_name, v_snap.system_prompt, v_snap.note, 'run_snapshot',
              encode(sha256((v_snap.id::text || v_snap.system_prompt)::bytea), 'hex'))
      returning id into v_new_snapshot_id;

      update jotl97ayswo1_evaluation_runs
        set prompt_version_id = v_new_snapshot_id
        where prompt_version_id = v_snap.id;
    end loop;
  end loop;

  -- 防御：旧 prompt / 旧快照仍被引用则中止（避免级联误删运行记录）
  if exists (select 1 from jotl97ayswo1_evaluation_runs where prompt_id = any(v_old_ids)) then
    raise exception 'prompt_unit_version_refactor: runs still reference old prompt rows, abort';
  end if;
  if exists (
    select 1 from jotl97ayswo1_evaluation_runs r
    join jotl97ayswo1_prompt_versions v on v.id = r.prompt_version_id
    where v.prompt_id = any(v_old_ids)
  ) then
    raise exception 'prompt_unit_version_refactor: runs still reference old snapshot rows, abort';
  end if;

  -- 删除旧 prompt 行（级联删除其旧快照）；再把单元行的 group_id 映射键置空
  delete from jotl97ayswo1_prompts where id = any(v_old_ids);
  update jotl97ayswo1_prompts set group_id = null where group_id is not null;

  -- 旧分组已升格为 Prompt 单元，清空遗留数据（表结构保留兼容既有 join）
  delete from jotl97ayswo1_prompt_groups;

  insert into jotl97ayswo1_schema_flags (key) values ('prompt_unit_version_refactor')
  on conflict (key) do nothing;
end $$;

commit;
