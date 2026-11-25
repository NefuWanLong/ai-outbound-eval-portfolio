-- Alter manual_verdict column type to text to support all 4 states correctly
ALTER TABLE jotl97ayswo1_evaluation_run_items
ALTER COLUMN manual_verdict TYPE text USING manual_verdict::text;
