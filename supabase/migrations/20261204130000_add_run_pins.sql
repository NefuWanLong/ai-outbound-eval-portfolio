-- Per-user pinned runs for the analytics result list.
-- Pinning is a personal view preference: each user pins their own set of runs,
-- one row per (run, user). Different users' pins never conflict with each other.
-- Pinned runs are sorted to the top of the batch table for that user only.

create table if not exists jotl97ayswo1_evaluation_run_pins (
  run_id uuid not null references jotl97ayswo1_evaluation_runs(id) on delete cascade,
  user_id text not null,
  created_at timestamptz not null default now(),
  primary key (run_id, user_id)
);

create index if not exists idx_jotl97ayswo1_run_pins_user
  on jotl97ayswo1_evaluation_run_pins (user_id);

comment on table jotl97ayswo1_evaluation_run_pins is 'Per-user pinned runs: analytics result list pins, isolated per user_id';
