import { query } from './lib/db';
async function main() {
  try {
    await query("select id, name, model from jotl97ayswo1_evaluation_runs limit 1");
    console.log("OK, name exists");
  } catch (e: any) {
    console.log("ERROR:", e.message);
  }
}
main().catch(console.error);
