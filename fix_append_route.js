const fs = require('fs');
let code = fs.readFileSync('app/api/run-batches/[id]/append/route.ts', 'utf-8');

code = code.replace(
  "        // 检查当前批次是否已经有该模型的运行\n        const modelExists = runs.some((r) => String(r.model) === newModel && Number(r.item_count) > 0);\n        if (modelExists) continue;",
  "        // 允许重复追加同模型，所以不再拦截 modelExists"
);

fs.writeFileSync('app/api/run-batches/[id]/append/route.ts', code);
