import { readFileSync } from 'node:fs';
import { parseYamlDataset, serializeYamlSample } from '../lib/case-utils';

const text = readFileSync(process.argv[2] || 'evalset.yaml', 'utf8');
const { samples, errors } = parseYamlDataset(text);
console.log('samples:', samples.length);
console.log('errors:', errors);
for (const s of samples) {
  console.log('---', s.sample_id, 'msgs=', s.messages.length, 'turn=', s.target_turn.turn, 'types=', JSON.stringify(s.label.problem_types), 'sev=', s.label.severity, 'session=', s.meta.session_id, 'user_id=', typeof s.meta.user_id, 'review=', s.meta.review, 'task_item_id=', typeof s.meta.task_item_id);
  if (s.sample_id === 'case_1086_1') {
    console.log('  1086 user_prompt len:', s.target_turn.user_prompt.length, 'original len:', s.target_turn.original_text.length);
    console.log('  1086 meta:', JSON.stringify(s.meta));
  }
  if (s.sample_id === 'case_1036_97') {
    console.log('  1036_97 original_text head:', JSON.stringify(s.target_turn.original_text.slice(0, 80)));
    console.log('  1036_97 original_text len:', s.target_turn.original_text.length);
    console.log('  1036_97 comment:', JSON.stringify(s.label.comment));
    console.log('  1036_97 expected:', JSON.stringify(s.label.expected_behavior));
  }
  if (s.sample_id === 'case_1040_11') {
    console.log('  1040 meta:', JSON.stringify(s.meta));
    console.log('  1040 msg0:', JSON.stringify(s.messages[0]));
    console.log('  1040 user_prompt:', JSON.stringify(s.target_turn.user_prompt));
    console.log('  1040 note:', JSON.stringify(s.target_turn.note));
  }
}

// 往返测试：序列化后重新解析，对比关键字段
let mismatch = 0;
for (const s of samples) {
  const text2 = serializeYamlSample(s);
  const { samples: back, errors: backErr } = parseYamlDataset(text2);
  if (backErr.length || back.length !== 1) {
    mismatch++;
    console.log('ROUNDTRIP parse fail', s.sample_id, backErr);
    continue;
  }
  const b = back[0];
  const diffs: string[] = [];
  if (JSON.stringify(s.messages) !== JSON.stringify(b.messages)) diffs.push('messages');
  if (JSON.stringify(s.target_turn) !== JSON.stringify(b.target_turn)) diffs.push('target_turn');
  if (JSON.stringify(s.label) !== JSON.stringify(b.label)) diffs.push('label');
  if (JSON.stringify(s.meta) !== JSON.stringify(b.meta)) diffs.push('meta');
  if (diffs.length) {
    mismatch++;
    console.log('ROUNDTRIP diff', s.sample_id, diffs.join(','));
    if (diffs.includes('messages')) {
      for (let i = 0; i < Math.max(s.messages.length, b.messages.length); i++) {
        const a1 = JSON.stringify(s.messages[i]);
        const b1 = JSON.stringify(b.messages[i]);
        if (a1 !== b1) console.log('  msg', i, '\n   src:', a1, '\n   bak:', b1);
      }
    }
    if (diffs.includes('target_turn')) {
      console.log('  src tt:', JSON.stringify(s.target_turn).slice(0, 300));
      console.log('  bak tt:', JSON.stringify(b.target_turn).slice(0, 300));
    }
    if (diffs.includes('label')) {
      console.log('  src label:', JSON.stringify(s.label));
      console.log('  bak label:', JSON.stringify(b.label));
    }
    if (diffs.includes('meta')) {
      console.log('  src meta:', JSON.stringify(s.meta));
      console.log('  bak meta:', JSON.stringify(b.meta));
    }
  }
}
console.log('roundtrip mismatch:', mismatch);
