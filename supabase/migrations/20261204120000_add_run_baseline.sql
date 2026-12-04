-- Add batch-level baseline run flag to evaluation runs.
-- is_baseline marks the single reference run of a matrix batch: its generator
-- outputs and manual verdicts are cloned by "append evaluation" (Judge / Prompt
-- tuning modes) so generation data stays identical across runs in one batch.
-- Only one run per batch is baseline; switching is done in a transaction
-- (clear all in batch, then set the chosen one).

alter table jotl97ayswo1_evaluation_runs
  add column if not exists is_baseline boolean not null default false;

create index if not exists idx_jotl97ayswo1_runs_baseline_batch
  on jotl97ayswo1_evaluation_runs (coalesce(matrix_batch_id, id))
  where is_baseline;

comment on column jotl97ayswo1_evaluation_runs.is_baseline is 'Baseline run of the batch: append-evaluation clones generator outputs and manual verdicts from it';
