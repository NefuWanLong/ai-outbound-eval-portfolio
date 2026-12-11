# Actual first-stage request snapshots

Approved plan: /root/.claude/plans/silly-cuddling-moth.md.

1. Read planning, database rules and installed Next route docs (done).
2. Migration first, synchronize full-schema; never fabricate historical requests.
3. Capture allowlisted HTTP body at dispatch, persist before dispatch, track response/transport uncertainty; propagate provenance through cache/clone/reuse.
4. Member-authorized detail UI, explicit force regeneration preserving default reuse.
5. Mocked tests, pnpm build, logs/health. No production model calls or commits. Migration application must be reported separately from source changes.
