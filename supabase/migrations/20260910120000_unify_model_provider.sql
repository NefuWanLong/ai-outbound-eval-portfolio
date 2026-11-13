-- 取消 Codex / Claude 的 provider 区分：所有模型统一走 OpenAI 兼容的 /chat/completions。
-- provider 列保留（历史兼容），但不再限制取值，新数据统一写入 'model'。
alter table jotl97ayswo1_evaluation_runs
  drop constraint if exists jotl97ayswo1_evaluation_runs_provider_check;

alter table jotl97ayswo1_evaluation_runs
  alter column provider set default 'model';

update jotl97ayswo1_evaluation_runs set provider = 'model' where provider in ('claude', 'codex');

drop index if exists jotl97ayswo1_runs_lookup_idx;
create index if not exists jotl97ayswo1_runs_lookup_idx
  on jotl97ayswo1_evaluation_runs(prompt_id, dataset_id, model, started_at desc);
