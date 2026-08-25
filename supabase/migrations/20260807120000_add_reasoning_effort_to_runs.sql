alter table jotl97ayswo1_evaluation_runs
  add column if not exists reasoning_effort text
  check (reasoning_effort is null or reasoning_effort in ('minimal', 'low', 'medium', 'high'));
