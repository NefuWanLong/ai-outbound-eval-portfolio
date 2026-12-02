const fs = require('fs');
let code = fs.readFileSync('components/AppendModal.tsx', 'utf-8');

code = code.replace(
  "        prompts: tab === 'prompt' ? Array.from(selectedPrompts) : [],",
  "        prompts: tab === 'prompt' ? Array.from(selectedPrompts) : [],\n        promptModels: tab === 'prompt' ? Array.from(selectedPromptModels) : [],"
);

fs.writeFileSync('components/AppendModal.tsx', code);
