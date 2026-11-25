import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

export async function GET() {
  // Safe DB schema migration and TEXT alignment for manual verdict and counts
  try {
    const results: string[] = [];

    // 1. Ensure manual_verdict is TEXT
    try {
      await query(`
        ALTER TABLE jotl97ayswo1_evaluation_run_items
        ALTER COLUMN manual_verdict TYPE text USING manual_verdict::text;
      `);
      results.push('Successfully altered manual_verdict to text');
    } catch (e) {
      results.push(`Failed to alter manual_verdict: ${e instanceof Error ? e.message : String(e)}`);
    }

    // 2. Ensure manual_comment is TEXT
    try {
      await query(`
        ALTER TABLE jotl97ayswo1_evaluation_run_items
        ADD COLUMN IF NOT EXISTS manual_comment text;
      `);
      results.push('Successfully added/verified manual_comment as text');
    } catch (e) {
      results.push(`Failed to add manual_comment: ${e instanceof Error ? e.message : String(e)}`);
    }

    // 3. Ensure evaluation_runs columns exist
    try {
      await query(`
        ALTER TABLE jotl97ayswo1_evaluation_runs
        ADD COLUMN IF NOT EXISTS manual_matched_cases integer not null default 0,
        ADD COLUMN IF NOT EXISTS manual_mismatched_cases integer not null default 0,
        ADD COLUMN IF NOT EXISTS manual_accuracy numeric;
      `);
      results.push('Successfully added/verified evaluation_runs manual count columns');
    } catch (e) {
      results.push(`Failed to add evaluation_runs columns: ${e instanceof Error ? e.message : String(e)}`);
    }

    return NextResponse.json({ success: true, results });
  } catch (error) {
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Internal server error' },
      { status: 500 }
    );
  }
}
