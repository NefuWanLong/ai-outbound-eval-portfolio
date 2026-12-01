const assert = require('assert');
const fs = require('fs');
const code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

// Ensure no tooltip for creator
assert(!code.includes('登录名 ${r.createdBy}'));

// Ensure no tooltip for delete run
assert(!code.includes('删除这条运行结果'));

// Ensure accuracy bar still has its tooltip
assert(code.includes('1 · 通过: ${matched}'));

// Ensure result breakdown still has its tooltip
assert(code.includes('{s.label}: {s.value}'));

console.log('Checks passed!');
