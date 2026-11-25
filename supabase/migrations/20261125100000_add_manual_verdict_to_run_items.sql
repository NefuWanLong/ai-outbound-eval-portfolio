ALTER TABLE jotl97ayswo1_evaluation_run_items 
ADD COLUMN IF NOT EXISTS manual_verdict INTEGER,
ADD COLUMN IF NOT EXISTS manual_comment TEXT;
