// Small local server that sends the same headers as vercel.json. To point the
// app at another Supabase, set SUPABASE_URL and SUPABASE_KEY.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.gz': 'application/octet-stream',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};
const { SUPABASE_URL, SUPABASE_KEY, PORT = 4173 } = process.env;
const { headers } = JSON.parse(await readFile('vercel.json', 'utf8')).headers[0];
const base = Object.fromEntries(headers.map((h) => [h.key, h.value]));
if (SUPABASE_URL)
  base['Content-Security-Policy'] = base['Content-Security-Policy'].replace(
    /https:\S+supabase\.co/,
    SUPABASE_URL,
  );

createServer(async (req, res) => {
  const path = normalize(new URL(req.url, 'http://x').pathname);
  const file = path === '/' ? '/index.html' : path;
  try {
    let body = await readFile(join('public', file));
    if (file === '/js/config.js' && SUPABASE_URL) {
      body = String(body)
        .replace(/(SUPABASE_URL = )'.*'/, `$1'${SUPABASE_URL}'`)
        .replace(/(SUPABASE_KEY = )'.*'/, `$1'${SUPABASE_KEY}'`);
    }
    res.writeHead(200, { ...base, 'Content-Type': types[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(PORT, () => console.log(`http://localhost:${PORT}`));
