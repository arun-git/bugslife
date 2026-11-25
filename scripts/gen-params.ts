// Regenerate the shipped params/*.json from the species table:  npm run params
import { writeFileSync } from 'node:fs';
import { SPECIES } from '../src/core/bug.ts';
import { exportParams } from '../src/core/params.ts';
for (const [key, sp] of Object.entries(SPECIES)) {
  writeFileSync(new URL(`../params/${key}.json`, import.meta.url), JSON.stringify(exportParams(sp, 1), null, 2) + '\n');
  console.log(`params/${key}.json`);
}
