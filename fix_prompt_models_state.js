const fs = require('fs');
let code = fs.readFileSync('components/AppendModal.tsx', 'utf-8');

code = code.replace(
  "  const [selectedPrompts, setSelectedPrompts] = useState<Set<string>>(new Set());",
  "  const [selectedPrompts, setSelectedPrompts] = useState<Set<string>>(new Set());\n  const [selectedPromptModels, setSelectedPromptModels] = useState<Set<string>>(new Set());"
);

code = code.replace(
  "    setSelectedPrompts(new Set());\n    setSearch('');",
  "    setSelectedPrompts(new Set());\n    setSelectedPromptModels(new Set());\n    setSearch('');"
);

code = code.replace(
  "                setBaseRunId(appendInfoData.existingRuns[0].id);\n              }",
  "                setBaseRunId(appendInfoData.existingRuns[0].id);\n              }\n            }\n            setSelectedPromptModels(new Set(finalExistingModels));"
);

fs.writeFileSync('components/AppendModal.tsx', code);
