-- Per-user pinned result sets (batch summary cards) for the analytics page.
-- Replaces the earlier per-run pinning: the pin target is the whole result set
-- (matrix batch), not individual runs.
-- Pinning stays a personal view preference: primary key (batch_key, user_id)
-- keeps every user's pins isolated; different users never conflict.
-- batch_key = coalesce(matrix_batch_id, run id), same identity the UI uses.

drop table if exists jotl97ayswo1_evaluation_run_pins;

create table if not exists jotl97ayswo1_evaluation_batch_pins (
  batch_key text not null,
  user_id text not null,
  created_at timestamptz not null default now(),
  primary key (batch_key, user_id)
);

create index if not exists idx_jotl97ayswo1_batch_pins_user
  on jotl97ayswo1_evaluation_batch_pins (user_id);

comment on table jotl97ayswo1_evaluation_batch_pins is 'Per-user pinned result sets (batch summary cards) on the analytics page, isolated per user_id';
