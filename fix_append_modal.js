const fs = require('fs');
let code = fs.readFileSync('components/AppendModal.tsx', 'utf-8');

code = code.replace(
  "const candidateModels = allModels.filter(\n          m => !existingModelSet.has(m.id) && (m.category === 'both' || m.category === 'eval')\n        );",
  "const candidateModels = allModels.filter(\n          m => m.category === 'both' || m.category === 'eval'\n        );"
);

code = code.replace(
  "if (!existingPromptSet.has(pKey)) {\n              candidatePrompts.push({ id: pKey, promptId: p.id, promptName: p.name, versionId: '', versionName: '草稿' });\n            }",
  "candidatePrompts.push({ id: pKey, promptId: p.id, promptName: p.name, versionId: '', versionName: '草稿' });"
);

code = code.replace(
  "if (!existingPromptSet.has(pKey)) {\n                candidatePrompts.push({ id: pKey, promptId: p.id, promptName: p.name, versionId: v.id, versionName: v.versionName });\n              }",
  "candidatePrompts.push({ id: pKey, promptId: p.id, promptName: p.name, versionId: v.id, versionName: v.versionName });"
);

fs.writeFileSync('components/AppendModal.tsx', code);
