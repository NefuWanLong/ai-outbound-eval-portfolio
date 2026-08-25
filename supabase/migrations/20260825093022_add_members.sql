-- 应用级权限：成员表（userid + 角色）
-- admin: 管理员，可管理成员 + 所有写操作
-- visitor: 访客，仅只读
create table if not exists jotl97ayswo1_members (
  id uuid primary key default gen_random_uuid(),
  user_id text not null unique,
  display_name text,
  role text not null default 'visitor' check (role in ('admin', 'visitor')),
  added_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_jotl97ayswo1_members_role on jotl97ayswo1_members(role);
