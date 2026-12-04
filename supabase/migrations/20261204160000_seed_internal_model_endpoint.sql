-- Seed the dedicated "internal model" API endpoint into model settings.
--
-- Target endpoint (POST /v1/chat/completions compatible OpenAI-style gateway):
--   base URL: http://nlp.zhenguanyu.com/api/nlp-llm-aicall-vision-server/v1
--   model:    YunVLM-27B-Wka-V23 (auto-discovered by GET /models on the preview
--             environment; mounted into the manual list below so that the
--             gateway router hits this endpoint by manual match instead of
--             falling back to the default endpoint).
--
-- The API key is NOT embedded here (secrets must not live in the repo).
-- At execution time the key is copied from an existing endpoint on the SAME
-- nlp.zhenguanyu.com domain (already verified to work against this service).
-- If no such key exists yet (fresh database) the endpoint is still seeded but
-- with an empty key; an admin can paste the key on the /models settings page.
--
-- Idempotent: re-running does not duplicate endpoints or models, does not
-- touch any other endpoint, and does NOT change which endpoint is default.
-- Data-only migration: no DDL, so full-schema.sql is unaffected.

-- Guard: only run when the api_endpoints column exists (created by
-- 20261125130000_model_api_endpoints.sql, which sorts before this file).
do $$
declare
  src_key text;
begin
  if not exists (
    select 1 from information_schema.columns
    where table_name = 'jotl97ayswo1_model_settings' and column_name = 'api_endpoints'
  ) then
    return; -- column not present yet; nothing to seed into
  end if;

  -- Copy the key from a same-domain endpoint at execution time (never store
  -- the literal key in this repo).
  select coalesce((e->>'apiKey'), '')
    into src_key
    from jotl97ayswo1_model_settings ms,
         jsonb_array_elements(ms.api_endpoints) e
    where ms.key = 'default'
      and (e->>'baseUrl') like '%nlp.zhenguanyu.com%'
      and coalesce(e->>'apiKey', '') <> ''
    limit 1;

  -- Row may not exist yet on a fresh database; create the default row first.
  insert into jotl97ayswo1_model_settings (key, base_url, api_key, api_endpoints)
  values ('default', '', '', '[]'::jsonb)
  on conflict (key) do nothing;

  -- Seed the endpoint if absent.
  if not exists (
    select 1
    from jotl97ayswo1_model_settings ms,
         jsonb_array_elements(ms.api_endpoints) e
    where ms.key = 'default'
      and (e->>'baseUrl') = 'http://nlp.zhenguanyu.com/api/nlp-llm-aicall-vision-server/v1'
  ) then
    update jotl97ayswo1_model_settings ms
      set api_endpoints = ms.api_endpoints || jsonb_build_object(
            'id', 'ep-internal-aicall',
            'name', 'nlp.zhenguanyu.com/api/nlp-llm-aicall-vision-server',
            'baseUrl', 'http://nlp.zhenguanyu.com/api/nlp-llm-aicall-vision-server/v1',
            'apiKey', src_key,
            'models', jsonb_build_array(jsonb_build_object('id', 'YunVLM-27B-Wka-V23')),
            'rateLimitTier', 'dedicated'
          ),
          updated_at = now()
      where ms.key = 'default';
  end if;
end;
$$;
