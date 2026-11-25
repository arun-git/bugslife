// Bundle everything into one self-contained HTML file (no server needed): node scripts/make-standalone.mjs
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const out = await build({
  entryPoints: ['src/app/main.ts'], bundle: true, minify: true, format: 'iife', target: 'es2022', write: false,
});
const js = out.outputFiles[0].text.replace(/<\/script>/g, '<\\/script>');
const html = readFileSync('index.html', 'utf8').replace(
  /<script type="module" src="\/src\/app\/main.ts"><\/script>/,
  () => `<script>${js}</script>`,
);
mkdirSync('dist', { recursive: true });
writeFileSync('dist/live-a-bugs-life.html', html);
console.log('wrote dist/live-a-bugs-life.html', (html.length / 1024).toFixed(1), 'KB');
