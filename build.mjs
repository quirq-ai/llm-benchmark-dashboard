// Builds the static site into dist/ (relative paths only, so it works at any URL prefix).
//   node build.mjs          build
//   node build.mjs serve    build, then serve dist/ on http://localhost:3000
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

const shell = readFileSync(join(root, 'src/shell.html'), 'utf8');
const page = readFileSync(join(root, 'src/page.html'), 'utf8');
if (!shell.includes('<!--PAGE-->')) throw new Error('src/shell.html has no <!--PAGE--> marker');
writeFileSync(join(dist, 'index.html'), shell.replace('<!--PAGE-->', page));
cpSync(join(root, 'src/dash-shim.js'), join(dist, 'dash-shim.js'));
cpSync(join(root, 'vendor'), join(dist, 'vendor'), { recursive: true });
cpSync(join(root, 'data'), join(dist, 'data'), { recursive: true });
console.log('built dist/');

if (process.argv[2] === 'serve') {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.csv': 'text/csv', '.txt': 'text/plain', '.png': 'image/png' };
  const port = Number(process.env.PORT || 3000);
  createServer((req, res) => {
    let p = join(dist, decodeURIComponent(new URL(req.url, 'http://x').pathname));
    if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
    if (!p.startsWith(dist) || !existsSync(p)) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' });
    createReadStream(p).pipe(res);
  }).listen(port, () => console.log(`serving dist/ on http://localhost:${port}`));
}
