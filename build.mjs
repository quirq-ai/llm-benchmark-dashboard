// Builds the static site into dist/ (relative paths only, so it works at any URL prefix).
//   node build.mjs          build
//   node build.mjs serve    build, then serve dist/ on http://localhost:$PORT (default 3000)
//
// Every folder in runs/ is one benchmark run: meta.json plus the summary CSVs from
// analyze.py (users, context, longdocs, timeline). They are collected into
// dist/data/runs.json, which the page loads, and copied to dist/runs/ for download.
//
// Every folder in evals/ is one quality eval of one model (MMLU-Pro so far): meta.json with
// the summary, subjects.csv (accuracy per subject) and answers.csv (each question's pick).
// meta.json and subjects.csv go into dist/data/evals.json; answers.csv and the question file
// evals/questions/ are fetched only when the answer browser opens.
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

// Quoted-field CSV (SWE-bench task titles contain commas and quotes).
export function parseCsvQuoted(text) {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some((x) => x !== '')) rows.push(row); row = []; }
    else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  const [head, ...rest] = rows;
  return rest.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

// swe/: agentic coding runs (SWE-bench Verified Mini). swe/tasks.csv lists the 50 tasks; each
// swe/<model>__swe-mini__<ts>/ holds meta.json (totals, settings, links) and results.csv (one row per task).
const REQUIRED_SWE = ['swe_id', 'benchmark', 'date', 'model_id', 'tasks', 'resolved', 'settings', 'source'];
export function loadSwe(dir = join(root, 'swe'), runs = null) {
  if (!existsSync(dir)) return { tasks: [], runs: [] };
  const models = runs ? new Set(runs.map((r) => r.meta.model.id)) : null;
  const tasks = parseCsvQuoted(readFileSync(join(dir, 'tasks.csv'), 'utf8'));
  const out = [];
  for (const id of readdirSync(dir).sort()) {
    const d = join(dir, id);
    if (!statSync(d).isDirectory()) continue;
    const meta = JSON.parse(readFileSync(join(d, 'meta.json'), 'utf8'));
    for (const k of REQUIRED_SWE) if (meta[k] == null) throw new Error(`swe/${id}/meta.json: missing "${k}"`);
    if (meta.swe_id !== id) throw new Error(`swe/${id}/meta.json: swe_id is "${meta.swe_id}", expected "${id}"`);
    if (models && !models.has(meta.model_id)) throw new Error(`swe/${id}: model "${meta.model_id}" has no serving run in runs/`);
    const results = parseCsvQuoted(readFileSync(join(d, 'results.csv'), 'utf8'));
    if (results.length !== meta.tasks) throw new Error(`swe/${id}: results.csv has ${results.length} rows, meta says ${meta.tasks}`);
    if (results.filter((r) => r.result === 'resolved').length !== meta.resolved) throw new Error(`swe/${id}: resolved count does not match results.csv`);
    out.push({ meta, results });
  }
  return { tasks, runs: out };
}

const REQUIRED_EVAL = ['eval_id', 'benchmark', 'date', 'model_id', 'questions', 'correct', 'accuracy', 'ci95', 'settings', 'source'];

export function loadEvals(dir = join(root, 'evals'), runs = null) {
  if (!existsSync(dir)) return [];
  const models = runs ? new Set(runs.map((r) => r.meta.model.id)) : null;
  const evals = [];
  for (const id of readdirSync(dir).sort()) {
    const d = join(dir, id);
    if (id === 'questions' || !statSync(d).isDirectory()) continue;
    const meta = JSON.parse(readFileSync(join(d, 'meta.json'), 'utf8'));
    for (const k of REQUIRED_EVAL) if (meta[k] == null) throw new Error(`evals/${id}/meta.json: missing "${k}"`);
    if (meta.eval_id !== id) throw new Error(`evals/${id}/meta.json: eval_id is "${meta.eval_id}", expected "${id}"`);
    if (models && !models.has(meta.model_id)) throw new Error(`evals/${id}: model "${meta.model_id}" has no serving run in runs/`);
    for (const f of ['subjects.csv', 'answers.csv']) if (!existsSync(join(d, f))) throw new Error(`evals/${id}: missing ${f}`);
    const subjects = parseCsv(readFileSync(join(d, 'subjects.csv'), 'utf8'));
    if (subjects.reduce((s, r) => s + +r.questions, 0) !== meta.questions) throw new Error(`evals/${id}: subjects.csv does not add up to ${meta.questions} questions`);
    evals.push({ meta, subjects });
  }
  return evals;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const runs = loadRuns();
  rmSync(dist, { recursive: true, force: true });
  mkdirSync(join(dist, 'data'), { recursive: true });
  const evals = loadEvals(join(root, 'evals'), runs);
  writeFileSync(join(dist, 'data', 'runs.json'), JSON.stringify({ built: new Date().toISOString(), runs }));
  writeFileSync(join(dist, 'data', 'evals.json'), JSON.stringify({ evals }));
  const swe = loadSwe(join(root, 'swe'), runs);
  writeFileSync(join(dist, 'data', 'swe.json'), JSON.stringify(swe));
  for (const f of readdirSync(join(root, 'src'))) cpSync(join(root, 'src', f), join(dist, f), { recursive: true });
  cpSync(join(root, 'vendor'), join(dist, 'vendor'), { recursive: true });
  cpSync(join(root, 'runs'), join(dist, 'runs'), { recursive: true });
  if (existsSync(join(root, 'evals'))) cpSync(join(root, 'evals'), join(dist, 'evals'), { recursive: true });
  console.log(`built dist/ with ${runs.length} run(s): ${runs.map((r) => r.meta.run_id).join(', ')}`);
  console.log(`and ${swe.runs.length} SWE-bench run(s): ${swe.runs.map((r) => r.meta.swe_id).join(', ') || 'none yet'}`);
  console.log(`and ${evals.length} eval(s): ${evals.map((e) => e.meta.eval_id).join(', ') || 'none yet'}`);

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
