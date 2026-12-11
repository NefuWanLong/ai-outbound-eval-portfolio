-- Temporary single-case tests need durable evidence before dispatch, without modifying saved runs.
CREATE TABLE IF NOT EXISTS jotl97ayswo1_generation_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_db_id uuid NOT NULL REFERENCES jotl97ayswo1_cases(id) ON DELETE CASCADE,
  snapshot jsonb NOT NULL,
  generator_output text,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE jotl97ayswo1_generation_evidence ENABLE ROW LEVEL SECURITY;
-- Server service-role only. No public policies.
REVOKE ALL ON jotl97ayswo1_generation_evidence FROM anon, authenticated;
