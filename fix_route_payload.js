const fs = require('fs');
let code = fs.readFileSync('app/api/run-batches/[id]/append/route.ts', 'utf-8');

code = code.replace(
  "const prompts = Array.isArray(body.prompts) ? body.prompts.map(String).filter(Boolean) : [];",
  "const prompts = Array.isArray(body.prompts) ? body.prompts.map(String).filter(Boolean) : [];\n    const promptModels = Array.isArray(body.promptModels) ? body.promptModels.map(String).filter(Boolean) : [];"
);

fs.writeFileSync('app/api/run-batches/[id]/append/route.ts', code);
