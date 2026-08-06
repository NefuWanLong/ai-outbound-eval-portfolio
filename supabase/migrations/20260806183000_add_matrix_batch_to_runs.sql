alter table jotl97ayswo1_evaluation_runs
  add column if not exists matrix_batch_id uuid;

create index if not exists jotl97ayswo1_runs_matrix_batch_idx
  on jotl97ayswo1_evaluation_runs(matrix_batch_id, started_at desc, id desc);
