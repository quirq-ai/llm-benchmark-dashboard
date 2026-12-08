// Builds the static site into dist/ (relative paths only, so it works at any URL prefix).
//   node build.mjs          build
//   node build.mjs serve    build, then serve dist/ on http://localhost:$PORT (default 3000)
//
// Every folder in runs/ is one benchmark run: meta.json plus the summary CSVs from
// analyze.py (users, context, longdocs, timeline). They are collected into
// dist/data/runs.json, which the page loads, and copied to dist/runs/ for download.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');
const TABLES = ['users', 'context', 'longdocs', 'timeline'];
const REQUIRED_META = ['run_id', 'date', 'model', 'hardware', 'engine', 'settings', 'source'];

// The CSVs are written by analyze.py: plain values, no quoted fields.
function parseCsv(text) {
  const [head, ...lines] = text.trim().split(/\r?\n/);
  const cols = head.split(',');
  return lines.filter(Boolean).map((l) => { const v = l.split(','); return Object.fromEntries(cols.map((c, i) => [c, v[i] ?? ''])); });
}

export function loadRuns(dir = join(root, 'runs')) {
  const runs = [];
  for (const id of readdirSync(dir).sort()) {
    const d = join(dir, id);
    if (!statSync(d).isDirectory()) continue;
    const meta = JSON.parse(readFileSync(join(d, 'meta.json'), 'utf8'));
    for (const k of REQUIRED_META) if (meta[k] == null) throw new Error(`runs/${id}/meta.json: missing "${k}"`);
    if (meta.run_id !== id) throw new Error(`runs/${id}/meta.json: run_id is "${meta.run_id}", expected "${id}"`);
    const run = { meta };
    for (const t of TABLES) {
      const f = join(d, `${t}.csv`);
      if (!existsSync(f)) throw new Error(`runs/${id}: missing ${t}.csv`);
      run[t] = parseCsv(readFileSync(f, 'utf8'));
    }
    runs.push(run);
  }
  if (!runs.length) throw new Error('runs/: no runs found');
  return runs;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const runs = loadRuns();
  rmSync(dist, { recursive: true, force: true });
  mkdirSync(join(dist, 'data'), { recursive: true });
  writeFileSync(join(dist, 'data', 'runs.json'), JSON.stringify({ built: new Date().toISOString(), runs }));
  for (const f of readdirSync(join(root, 'src'))) cpSync(join(root, 'src', f), join(dist, f));
  cpSync(join(root, 'vendor'), join(dist, 'vendor'), { recursive: true });
  cpSync(join(root, 'runs'), join(dist, 'runs'), { recursive: true });
  console.log(`built dist/ with ${runs.length} run(s): ${runs.map((r) => r.meta.run_id).join(', ')}`);

  if (process.argv[2] === 'serve') {
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.csv': 'text/csv', '.txt': 'text/plain', '.png': 'image/png' };
    const port = Number(process.env.PORT || 3000);
    createServer((req, res) => {
      let p = join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname));
      if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
      if (!p.startsWith(dist) || !existsSync(p)) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' });
      createReadStream(p).pipe(res);
    }).listen(port, () => console.log(`serving dist/ on http://localhost:${port}`));
  }
}
