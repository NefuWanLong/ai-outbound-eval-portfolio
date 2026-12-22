# Findings

- Prompt and evaluation runtime is centralized in `lib/run-utils.ts`; `resolveGeneratorSystemPrompt` merges configured system prompt and generated case context.
- `RunInput` is the shared input type for batch/single/append paths, so adding an optional injection block preserves old behavior.
- `lib/prompt-eval-types.ts` contains shared config/type conventions.
- Implemented pure `lib/failure-sample-injection.ts`: validates limits, filters signals, truncates total chars, and emits an explicit reference block. It does not alter Prompt version content.
