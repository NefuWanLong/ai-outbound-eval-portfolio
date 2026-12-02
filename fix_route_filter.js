const fs = require('fs');
let code = fs.readFileSync('app/api/run-batches/[id]/append/route.ts', 'utf-8');

code = code.replace(
  "      for (const r of runs) {\n        if (Number(r.item_count) <= 0) continue;\n        const model = String(r.model);",
  "      for (const r of runs) {\n        if (Number(r.item_count) <= 0) continue;\n        const model = String(r.model);\n        if (promptModels.length > 0 && !promptModels.includes(model)) continue;"
);

// 也要更新一下注释
code = code.replace(
  "// 新 Prompt 版本要对批次内「所有已评测过的模型」各跑一遍",
  "// 新 Prompt 版本要对批次内「选中的评测模型」各跑一遍"
);

fs.writeFileSync('app/api/run-batches/[id]/append/route.ts', code);
