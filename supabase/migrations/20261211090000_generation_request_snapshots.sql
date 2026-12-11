-- Actual first-stage HTTP request evidence. NULL means historical/unavailable, not reconstructed.
ALTER TABLE jotl97ayswo1_evaluation_run_items
  ADD COLUMN IF NOT EXISTS generation_snapshot jsonb;
COMMENT ON COLUMN jotl97ayswo1_evaluation_run_items.generation_snapshot IS
  'Allowlisted generation request attempts and original run/item provenance; no headers or endpoint credentials. NULL means unavailable.';
