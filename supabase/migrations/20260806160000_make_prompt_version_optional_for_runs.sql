-- Prompt runs now compare Prompt records directly; Prompt Version is no longer required for new runs.
-- Keep the legacy column for old run history, but allow new runs to store NULL.
alter table jotl97ayswo1_evaluation_runs
  alter column prompt_version_id drop not null;

alter table jotl97ayswo1_evaluation_runs
  drop constraint if exists jotl97ayswo1_evaluation_runs_prompt_version_id_fkey;

alter table jotl97ayswo1_evaluation_runs
  add constraint jotl97ayswo1_evaluation_runs_prompt_version_id_fkey
  foreign key (prompt_version_id)
  references jotl97ayswo1_prompt_versions(id)
  on delete set null;
