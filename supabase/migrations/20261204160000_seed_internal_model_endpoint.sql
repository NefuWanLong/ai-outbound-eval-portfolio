-- Seed the dedicated "internal model" API endpoint into model settings.
--
-- Target endpoint (OpenAI-compatible gateway):
--   base URL: http://nlp.zhenguanyu.com/api/nlp-llm-aicall-vision-server/v1
--   model:    YunVLM-27B-Wka-V23
--
-- The internal gateway does NOT require an API key: requests without an
-- Authorization header are accepted (verified against /models and
-- /chat/completions). The endpoint is therefore seeded with an EMPTY key;
-- an admin can still paste a key later on the /models settings page.
--
-- Two branches, depending on whether the endpoint list has ever been saved
-- through the settings page (see lib/model-endpoints.ts):
--   * api_endpoints non-empty  → it is the single source of truth: append the
--     endpoint object directly (skip if the baseUrl already exists).
--   * api_endpoints empty/'[]' → the list must stay untouched: the read side
--     lazily projects the legacy columns (base_url/api_key/custom_models)
--     into endpoints, and materializing a partial list here would drop the
--     existing default endpoint. Instead, seed the model into custom_models
--     with its own baseUrl; the legacy projection then groups it into a
--     dedicated endpoint automatically (same semantics as the app code).
--
-- Idempotent: re-running inserts nothing twice and does not change which
-- endpoint is default. Data-only migration: no DDL, so full-schema.sql is
-- unaffected.

do $$
begin
  -- Guard: only run when the api_endpoints column exists (created by
  -- 20261125130000_model_api_endpoints.sql, which sorts before this file).
  if not exists (
    select 1 from information_schema.columns
    where table_name = 'jotl97ayswo1_model_settings' and column_name = 'api_endpoints'
  ) then
    return;
  end if;

  -- Row may not exist yet on a fresh database; create the default row first.
  insert into jotl97ayswo1_model_settings (key, base_url, api_key, custom_models, api_endpoints)
  values ('default', '', '', '[]'::jsonb, '[]'::jsonb)
  on conflict (key) do nothing;

  if exists (
    select 1 from jotl97ayswo1_model_settings ms
    where ms.key = 'default'
      and ms.api_endpoints is not null
      and jsonb_typeof(ms.api_endpoints) = 'array'
      and jsonb_array_length(ms.api_endpoints) > 0
  ) then
    -- Endpoint list already saved through the settings page → append there.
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
              'apiKey', '',
              'models', jsonb_build_array(jsonb_build_object('id', 'YunVLM-27B-Wka-V23')),
              'rateLimitTier', 'dedicated'
            ),
            updated_at = now()
        where ms.key = 'default';
    end if;
  else
    -- Endpoint list never saved → seed through the legacy columns so the
    -- read-side lazy projection picks it up (a custom model carrying its own
    -- baseUrl lands in a dedicated endpoint with that model in its list).
    if not exists (
      select 1
      from jotl97ayswo1_model_settings ms,
           jsonb_array_elements(ms.custom_models) m
      where ms.key = 'default'
        and (m->>'id') = 'YunVLM-27B-Wka-V23'
    ) then
      update jotl97ayswo1_model_settings ms
        set custom_models = ms.custom_models || jsonb_build_object(
              'id', 'YunVLM-27B-Wka-V23',
              'baseUrl', 'http://nlp.zhenguanyu.com/api/nlp-llm-aicall-vision-server/v1'
            ),
            updated_at = now()
        where ms.key = 'default';
    end if;
  end if;
end;
$$;
