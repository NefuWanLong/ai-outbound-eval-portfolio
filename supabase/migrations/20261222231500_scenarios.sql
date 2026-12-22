CREATE TABLE IF NOT EXISTS jotl97ayswo1_scenarios (
 id uuid primary key default gen_random_uuid(),
 family uuid not null,
 version integer not null,
 script jsonb not null,
 created_at timestamptz not null default now(),
 unique(family,version)
);
CREATE TABLE IF NOT EXISTS jotl97ayswo1_scenario_runs (
 id uuid primary key default gen_random_uuid(),
 scenario uuid not null references jotl97ayswo1_scenarios(id),
 config jsonb not null,
 state jsonb not null,
 revision integer not null default 0,
 locked_until timestamptz,
 review text,
 created_at timestamptz not null default now()
);
