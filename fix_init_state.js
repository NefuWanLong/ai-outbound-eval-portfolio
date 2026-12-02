const fs = require('fs');
let code = fs.readFileSync('components/AppendModal.tsx', 'utf-8');

code = code.replace(
  "        const existingPromptSet = new Set(finalExistingPrompts);",
  "        const existingPromptSet = new Set(finalExistingPrompts);\n        setSelectedPromptModels(new Set(finalExistingModels));"
);

fs.writeFileSync('components/AppendModal.tsx', code);
