-- Model API endpoints.
--
-- Adds the api_endpoints column to model_settings. The legacy columns
-- (base_url / api_key / custom_models) are intentionally kept:
--   * While api_endpoints is '[]' the application projects the legacy columns into
--     an endpoint list at read time, so nothing has to be rewritten here.
--   * Once the admin saves the endpoint list it becomes the single source of truth
--     and the legacy columns are kept in sync as a projection (an older build can
--     still read the row after a code rollback).
--
-- No data is moved in this migration: a non-empty manual model list switches off
-- /models auto-discovery for that endpoint, so rewriting rows here could silently
-- hide models on a database whose custom_models differs from the one we inspected.
--
-- EXPAND-ONLY and idempotent.

alter table jotl97ayswo1_model_settings
  add column if not exists api_endpoints jsonb not null default '[]'::jsonb;

comment on column jotl97ayswo1_model_settings.api_endpoints is
  'API endpoints: [{ id, name, baseUrl, apiKey, models: [{ id, name? }], isDefault?, rateLimitTier? }]. Empty array = not configured yet, the app projects base_url / api_key / custom_models instead. models=[] means auto-discover via GET /models; non-empty = explicit manual list (auto-discovery is skipped).';
