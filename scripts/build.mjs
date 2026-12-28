// Copies the browser files of the libraries into public/vendor, and writes
// public/sw.js. There is no bundler: the app's own code is served as written.
import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';

const files = {
  '@supabase/supabase-js/dist/umd/supabase.js': 'supabase.js',
  '@fontsource-variable/inter-tight/files/inter-tight-latin-wght-normal.woff2': 'inter-tight-latin.woff2',
  '@fontsource-variable/inter-tight/files/inter-tight-vietnamese-wght-normal.woff2':
    'inter-tight-vietnamese.woff2',
  'tesseract.js/dist/tesseract.esm.min.js': 'tesseract.esm.min.js',
  'tesseract.js/dist/worker.min.js': 'worker.min.js',
  'tesseract.js-core/tesseract-core-lstm.wasm.js': 'tesseract-core-lstm.wasm.js',
  'tesseract.js-core/tesseract-core-simd-lstm.wasm.js': 'tesseract-core-simd-lstm.wasm.js',
  'tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js': 'tesseract-core-relaxedsimd-lstm.wasm.js',
  '@tesseract.js-data/vie/4.0.0_best_int/vie.traineddata.gz': 'vie.traineddata.gz',
};

await rm('public/vendor', { recursive: true, force: true });
await mkdir('public/vendor', { recursive: true });
for (const [from, to] of Object.entries(files)) {
  await cp(`node_modules/${from}`, `public/vendor/${to}`);
}

// The list of files the phone keeps, and a version that changes with any of
// them or with the headers. The image reader is large and rarely used, so the
// browser fetches it when it is needed.
const LARGE = /tesseract|worker\.min|traineddata/;
const kept = (await readdir('public', { recursive: true, withFileTypes: true }))
  .filter((f) => f.isFile())
  .map((f) => join(f.parentPath, f.name).split(sep).slice(1).join('/'))
  .filter((f) => f !== 'sw.js' && !LARGE.test(f))
  .sort();
const hash = createHash('sha256').update(await readFile('vercel.json'));
for (const f of kept) hash.update(f).update(await readFile(`public/${f}`));
const paths = kept.map((f) => (f === 'index.html' ? '/' : `/${f}`));
const worker = await readFile('scripts/sw.js', 'utf8');
await writeFile(
  'public/sw.js',
  worker
    .replace("VERSION = ''", `VERSION = '${hash.digest('hex').slice(0, 16)}'`)
    .replace('FILES = []', `FILES = ${JSON.stringify(paths)}`),
);
