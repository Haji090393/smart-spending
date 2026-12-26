// Copies the browser files of the libraries into public/vendor. There is no
// bundler: the app's own code is served as written.
import { cp, mkdir, rm } from 'node:fs/promises';

const files = {
  '@supabase/supabase-js/dist/umd/supabase.js': 'supabase.js',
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
