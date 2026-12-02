const fs = require('fs');
let code = fs.readFileSync('components/AppendModal.tsx', 'utf-8');

code = code.replace(
  "(tab === 'case' ? selectedCases.size === 0 : tab === 'model' ? selectedModels.size === 0 : selectedPrompts.size === 0)",
  "(tab === 'case' ? selectedCases.size === 0 : tab === 'model' ? selectedModels.size === 0 : (selectedPrompts.size === 0 || selectedPromptModels.size === 0))"
);

fs.writeFileSync('components/AppendModal.tsx', code);
