// Enforces Vera's language rule on the patient app. Run: npm run check:copy
// 1. No banned (judging/diagnosing) phrases anywhere in src/.
// 2. No hard-coded user-facing text in screens: it must live in src/copy/strings.ts.
// Keep the banned list in sync with backend/ml_client.py and docs/LANGUAGE.md.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const BANNED = /\b(not real|isn['’]?t real|wasn['’]?t real|aren['’]?t real|weren['’]?t real|imagin\w*|hallucinat\w*|delusion\w*|psychotic|psychosis|paranoi\w*|crazy|in your head|made it up|symptom\w*)\b/i;
// The rule's own documentation in strings.ts quotes the banned phrases on purpose.
const ALLOW_LINE = /✗|ALLOWED-EXAMPLE/;

const files = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(f)) files.push(p);
  }
})(join(ROOT, 'src'));

let problems = 0;
for (const file of files) {
  const rel = relative(ROOT, file);
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    if (BANNED.test(line) && !ALLOW_LINE.test(line)) {
      console.log(`${rel}:${i + 1}  banned phrase: ${line.trim()}`);
      problems++;
    }
    // JSX text like <Text>Hello there</Text> outside the strings file.
    if (rel.endsWith('.tsx') && />\s*[A-Za-z][A-Za-z ,.'!?]{3,}\s*</.test(line) && !line.includes('{')) {
      console.log(`${rel}:${i + 1}  hard-coded text (move it to src/copy/strings.ts): ${line.trim()}`);
      problems++;
    }
  });
}
if (problems) {
  console.log(`\n${problems} problem(s). See docs/LANGUAGE.md.`);
  process.exit(1);
}
console.log(`Copy check passed (${files.length} files).`);
