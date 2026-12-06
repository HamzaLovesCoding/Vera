// Checks src/journal/extract.ts against cases labelled by the ML repo's extract_journal (Python). Run: npm run check:extract
// The phone and the ML service must give the same reflection the same labels, and above all the same risk flag.
// When either side's rules change, regenerate extract-cases.json from reality_check/vera_contract.py.
import { readFileSync } from 'node:fs';

import { extractOnDevice } from '../src/journal/extract.ts';

const cases = JSON.parse(readFileSync(new URL('./extract-cases.json', import.meta.url), 'utf8'));
const bad = cases.filter((c) => JSON.stringify(extractOnDevice(c.text)) !== JSON.stringify(c.expected));
for (const c of bad) console.error(`✗ ${JSON.stringify(c.text)}\n  expected ${JSON.stringify(c.expected)}\n  got      ${JSON.stringify(extractOnDevice(c.text))}`);
if (bad.length) process.exit(1);
console.log(`Extraction check passed (${cases.length} cases).`);
