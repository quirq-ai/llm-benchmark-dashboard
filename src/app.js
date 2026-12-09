// bench (quirq): every benchmark run, scored and ranked, with model, compare, runs
// and method pages. Plain ES module + d3 (global). Routes live in the URL hash.
import { CATEGORIES, METRICS, PRESETS, scoreRuns, leaderboard, requestCount } from './scoring.js';

const app = document.getElementById('app');
const pop = document.getElementById('pop');
const D = { runs: [], color: new Map(), ring: new Set(), models: [], evals: [], swe: { tasks: [], runs: [] } };
const S = { preset: 'balanced', weights: { ...PRESETS[0].weights }, slo: { ...PRESETS[0].slo }, cat: 'overall', adjustOpen: false, sortRuns: 'date' };
let redraw = () => {};

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => (v === '' || v == null ? NaN : +v);
const f0 = d3.format(',.0f'), f1 = d3.format(',.1f');
const secs = (s) => (!(s >= 0) ? '—' : s < 1 ? f0(s * 1000) + ' ms' : s < 10 ? f1(s) + ' s' : f0(s) + ' s');
const secAxis = (v) => (v < 1 ? `${f0(v * 1000)}ms` : `${d3.format('~g')(v)}s`);
const tokFmt = (n) => (n >= 1e6 ? d3.format('.2~f')(n / 1e6) + 'M' : n >= 1000 ? f0(n / 1000) + 'K' : f0(n));
const fmt = (m, v) => {
  if (!(v >= 0) || isNaN(v)) return '—';
  if (m.unit === 's') return secs(v);
  if (m.unit === 'tokens') return tokFmt(v);
  if (m.unit === 'tok/s') return `${f0(v)} tok/s`;
  if (m.unit === '%') return `${f1(v)}%`;
  return f0(v);
};
const dateFmt = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const colorOf = (id) => D.color.get(id) || 'var(--fg-3)';
// The palette has 8 validated colours. Models 9–16 reuse them in the same order, and are drawn as
// hollow rings instead of filled dots everywhere a marker stands for a model, so two models that
// share a colour stay distinguishable on any page that shows both. Colour and shape stay fixed per
// model whichever page or order it appears in.
const isRing = (id) => D.ring.has(id);
const dot = (id, tag = 'span') => `<${tag} class="dot${isRing(id) ? ' ring' : ''}" style="--c:${colorOf(id)}"></${tag}>`;
const sc0 = (v) => (isNaN(v) ? '—' : f0(v));
const accLevel = (a) => (a >= 85 ? 5 : a >= 75 ? 4 : a >= 65 ? 3 : a >= 50 ? 2 : a >= 35 ? 1 : 0);
const pct = (x) => `${f1(100 * x)}%`;
const heatLevel = (s) => (s >= 95 ? 5 : s >= 80 ? 4 : s >= 65 ? 3 : s >= 50 ? 2 : s >= 30 ? 1 : 0);
const medal = (r) => (r <= 3 ? `<span class="medal ${['g', 's', 'b'][r - 1]}">${r}</span>` : r);
const scored = () => scoreRuns(D.runs, { weights: S.weights, slo: S.slo });

// ---------- pagination: every list of models shows PER at a time ----------
// S.pg[key] holds the page of each list; a list keeps its page when the view re-renders.
const PER = 8;
S.pg = {};
const pageCount = (n) => Math.max(1, Math.ceil(n / PER));
function pageOf(key, list) {
  const p = Math.min(Math.max(0, S.pg[key] || 0), pageCount(list.length) - 1);
  S.pg[key] = p;
  return list.slice(p * PER, p * PER + PER);
}
// Pager for a list: nothing when it fits on one page. `what` names the items (models, runs).
function pagerHtml(key, n, what = 'models') {
  if (n <= PER) return '';
  const pages = pageCount(n), p = Math.min(S.pg[key] || 0, pages - 1), from = p * PER + 1, to = Math.min(n, from + PER - 1);
  return `<nav class="pager" aria-label="Pages of ${esc(what)}">
    <button class="pill" type="button" data-pgk="${key}" data-pgto="${p - 1}" ${p === 0 ? 'disabled' : ''} aria-label="Previous page">←</button>
    ${d3.range(pages).map((i) => `<button class="pill" type="button" data-pgk="${key}" data-pgto="${i}" aria-pressed="${i === p}" aria-label="Page ${i + 1}">${i + 1}</button>`).join('')}
    <button class="pill" type="button" data-pgk="${key}" data-pgto="${p + 1}" ${p >= pages - 1 ? 'disabled' : ''} aria-label="Next page">→</button>
    <span class="small muted">${what} ${from}–${to} of ${n}</span></nav>`;
}
function bindPagers(root, rerender) {
  root.querySelectorAll('[data-pgk]').forEach((b) => b.addEventListener('click', () => { S.pg[b.dataset.pgk] = +b.dataset.pgto; rerender(); }));
}

// ---------- explanations (popovers) ----------
const TERMS = {
  score: { t: 'Score (0–100)', d: 'Each metric is scored against the best run on the board (best = 100). Categories average their metrics; the overall score weights the categories by the use case you pick, times the share of requests that succeeded.', f: 'overall = Σ weight × category ÷ Σ weight × success rate' },
  runs: { t: 'Runs', d: 'How many benchmark runs this model has. The leaderboard shows its best run under the current weights; every run is kept on the Runs page.' },
  ttft: { t: 'Time to first token', d: 'From sending a request until the first token comes back. Includes any time waiting in line and reading the prompt. Voice needs well under a second.' },
  tps: { t: 'Tokens per second, per person', d: 'How fast one answer is written once it starts (1 ÷ median time between tokens). People read about 5–8 tokens/s and speak about 3.' },
  slo: { t: 'Targets for "users within target"', d: 'A step of the users test counts only if the median answer starts within the time target AND the typical person gets at least the speed target. The score is the largest such step.' },
  pending: { t: 'Quality pending', d: 'This model\'s MMLU-Pro eval has not finished yet. Quality joins the overall score once every model on the board has a result, so no model is lifted or sunk by being evaluated first.' },
  ci: { t: '95% range', d: 'With 2,000 questions an accuracy is known to within about ±2 points. If two models\' ranges overlap, the sample cannot tell them apart with confidence (Wilson interval).' },
  tpa: { t: 'Tokens per answer', d: 'Mean tokens the model wrote per question, including its step-by-step working. More tokens means more time and cost per answer.' },
  swe: { t: 'SWE-bench Verified Mini', d: '50 real GitHub issues (25 Django, 25 Sphinx) from SWE-bench Verified. The model works alone in the project\'s official Docker image with only a shell (mini-SWE-agent, up to 250 steps), with no network. Resolved = the official grader applies its patch and every hidden test that must start passing does, and every test that passed still passes.' },
  swe_ci: { t: '95% range', d: 'With 50 tasks one task is 2 points, and a result is known only to within about ±13 points. Two models a few tasks apart cannot be told apart.' },
  swe_mode: { t: 'How the model runs commands', d: 'text: the model writes one shell command per reply in a fenced block, and a reply with zero or two commands is rejected. tool calls: the model calls a bash tool through the API\'s tool calling. Each model is shown with its best mode; some models (gpt-oss) follow the text format poorly, so they were also run with tool calls.' },
  swe_fmt: { t: 'Stopped on format', d: 'Tasks where the agent was stopped after three replies in a row that did not hold exactly one command in the required fenced block. These end with no patch, so they count as unresolved however good the model\'s idea was.' },
  swe_steps: { t: 'Steps', d: 'Median number of model replies per task, each running one shell command.' },
  frontier: { t: 'Not beaten on both', d: 'A model is on the frontier if no other model is both faster (higher serving score) and more accurate. Every other model has someone better on both axes.' },
  p90: { t: 'Slowest 10%', d: 'The 90th percentile: one request in ten was this slow or slower.' },
};
for (const m of METRICS) TERMS[m.id] = { t: m.name, d: m.what, f: m.better === 'low' ? 'score = best ÷ value × 100' : m.scale === 'log' ? 'score = log₂(1+value) ÷ log₂(1+best) × 100' : 'score = value ÷ best × 100' };
for (const c of CATEGORIES) TERMS[c.id] = { t: c.name, d: c.what + ' Score: the mean of ' + METRICS.filter((m) => m.cat === c.id).map((m) => m.name.toLowerCase()).join(' and ') + '.' };
const info = (k) => `<button class="info" type="button" data-info="${k}" aria-label="About ${esc(TERMS[k]?.t || k)}">i</button>`;

function showPop(el) {
  const k = el.dataset.info; const t = TERMS[k] || { t: k, d: el.dataset.text || '' };
  pop.innerHTML = `<b>${esc(t.t)}</b>${esc(t.d)}${t.f ? `<div class="f">${esc(t.f)}</div>` : ''}${el.dataset.extra ? `<div class="f">${esc(el.dataset.extra)}</div>` : ''}`;
  const r = el.getBoundingClientRect(); pop.classList.add('on');
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let x = Math.min(Math.max(8, r.left + r.width / 2 - pw / 2), innerWidth - pw - 8);
  let y = r.bottom + 8; if (y + ph > innerHeight - 8) y = r.top - ph - 8;
  pop.style.left = `${x}px`; pop.style.top = `${y}px`;
}
const hidePop = () => pop.classList.remove('on');
document.addEventListener('pointerover', (e) => { const el = e.target.closest('[data-info]'); el ? showPop(el) : hidePop(); });
document.addEventListener('focusin', (e) => { const el = e.target.closest('[data-info]'); el ? showPop(el) : hidePop(); });
document.addEventListener('scroll', hidePop, { passive: true });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hidePop(); });

// ---------- theme ----------
document.getElementById('theme').addEventListener('click', () => {
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  const cur = document.documentElement.dataset.theme || (dark ? 'dark' : 'light');
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('theme', next); } catch (e) {}
  redraw();
});

// ---------- charts ----------
function lineChart(el, o) {
  const series = o.series.map((s) => ({ ...s, pts: s.rows.map((r) => ({ r, x: num(r[o.x]), y: num(r[s.key]) })).filter((p) => !isNaN(p.x) && !isNaN(p.y) && (!o.ylog || p.y > 0)).sort((a, b) => a.x - b.x) })).filter((s) => s.pts.length);
  if (!series.length) { el.innerHTML = '<p class="muted small">No data for this run.</p>'; return; }
  const all = series.flatMap((s) => s.pts);
  const W = el.clientWidth || 320, H = 260, narrow = W < 420;
  const m = { t: 16, r: 18, b: 28, l: o.left || 50 };
  const xs = (o.xlog ? d3.scaleLog().base(2) : d3.scaleLinear()).domain(d3.extent(all, (p) => p.x)).range([m.l, W - m.r]);
  const ys = (o.ylog ? d3.scaleLog().domain([d3.min(all, (p) => p.y) * 0.8, d3.max(all, (p) => p.y) * 1.25]) : d3.scaleLinear().domain([0, d3.max(all, (p) => p.y) * 1.12])).nice().range([H - m.b, m.t]);
  const xt = o.xticks === 'data' ? [...new Set(all.map((p) => p.x))].sort((a, b) => a - b) : o.xticks ? o.xticks.filter((t) => t >= xs.domain()[0] && t <= xs.domain()[1]) : xs.ticks(narrow ? 4 : 7);
  const xtv = narrow && xt.length > 5 ? xt.filter((_, i) => i % 2 === 0 || i === xt.length - 1) : xt;
  const yt = o.ylog ? ys.ticks(5).filter((t) => [1, 2, 5].includes(+String(t.toExponential()).charAt(0))) : ys.ticks(5);
  const svg = d3.select(el).html('').append('svg').attr('role', 'img').attr('aria-label', o.aria);
  svg.append('g').attr('class', 'grid').selectAll('line').data(yt).join('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', ys).attr('y2', ys);
  svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(xs).tickValues(xtv).tickFormat(o.xfmt || f0).tickSizeOuter(0));
  svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(ys).tickValues(yt).tickFormat(o.yfmt || f0).tickSizeOuter(0)).call((g) => g.select('.domain').remove());
  (o.refs || []).forEach((ref, i) => {
    if (ref.x == null || ref.x < xs.domain()[0] || ref.x > xs.domain()[1]) return;
    svg.append('line').attr('class', 'ref').attr('x1', xs(ref.x)).attr('x2', xs(ref.x)).attr('y1', m.t).attr('y2', H - m.b).style('stroke', ref.color || null).style('stroke-dasharray', '2 3');
    const left = xs(ref.x) > W - 120;
    svg.append('text').attr('class', 'lbl').attr('text-anchor', left ? 'end' : 'start').attr('x', xs(ref.x) + (left ? -4 : 4)).attr('y', m.t + 8 + i * 13).text(ref.label);
  });
  series.forEach((s) => {
    svg.append('path').attr('fill', 'none').style('stroke', s.color).attr('stroke-width', 2).style('stroke-dasharray', s.dash ? '6 4' : null).attr('d', d3.line().x((p) => xs(p.x)).y((p) => ys(p.y))(s.pts));
    if (o.dots !== false) svg.append('g').selectAll('circle').data(s.pts).join('circle').attr('r', 4).attr('cx', (p) => xs(p.x)).attr('cy', (p) => ys(p.y))
      .style('fill', s.dash ? 'var(--panel)' : s.color).style('stroke', s.dash ? s.color : 'var(--panel)').attr('stroke-width', 2);
    if (s.end) { const p = s.pts[s.pts.length - 1]; svg.append('text').attr('class', 'lbl').attr('text-anchor', 'end').attr('x', xs(p.x)).attr('y', ys(p.y) - 9).text(s.end(p)); }
  });
  const xsAll = [...new Set(all.map((p) => p.x))].sort((a, b) => a - b);
  const tip = d3.select(el).append('div').attr('class', 'tip').style('opacity', 0);
  const cross = svg.append('line').attr('class', 'ref').attr('y1', m.t).attr('y2', H - m.b).style('opacity', 0);
  svg.append('rect').attr('x', m.l).attr('y', m.t).attr('width', Math.max(0, W - m.l - m.r)).attr('height', H - m.t - m.b).attr('fill', 'transparent')
    .on('pointermove', (ev) => {
      const [px] = d3.pointer(ev);
      const x = xsAll.reduce((a, b) => (Math.abs(xs(b) - px) < Math.abs(xs(a) - px) ? b : a), xsAll[0]);
      cross.attr('x1', xs(x)).attr('x2', xs(x)).style('opacity', 1);
      tip.style('opacity', 1).html('');
      const any = series.map((s) => s.pts.find((p) => p.x === x)).find(Boolean);
      tip.append('div').append('b').text(o.tipTitle(x, any && any.r));
      series.forEach((s) => { const p = s.pts.find((q) => q.x === x); const row = tip.append('div').attr('class', 'row'); row.append('i').attr('class', 'dot').style('background', s.color); row.append('span').text(`${s.label}: ${p ? (o.tipFmt || o.yfmt || f0)(p.y) : '—'}`); });
      const tw = tip.node().offsetWidth;
      tip.style('left', `${xs(x) + 12 + tw > W ? Math.max(0, xs(x) - tw - 12) : xs(x) + 12}px`).style('top', '6px');
    })
    .on('pointerleave', () => { tip.style('opacity', 0); cross.style('opacity', 0); });
}

// Labelled scatter. pts: [{ id, name, x, y, lo?, hi?, title, dim? }]; o: { aria, xlab, ylab, xdom, ydom, xticks, yticks, yfmt, frontier }
function scatterPts(el, pts, o) {
  const W = el.clientWidth || 320, H = o.height || 300, m = { t: 16, r: 24, b: 40, l: 48 };
  const xs = d3.scaleLinear().domain(o.xdom || [0, 105]).range([m.l, W - m.r]);
  const ys = d3.scaleLinear().domain(o.ydom || [0, 105]).range([H - m.b, m.t]);
  const svg = d3.select(el).html('').append('svg').attr('role', 'img').attr('aria-label', o.aria);
  svg.style('height', `${H}px`);
  const xt = o.xticks || [0, 25, 50, 75, 100], yt = o.yticks || [0, 25, 50, 75, 100];
  svg.append('g').attr('class', 'grid').selectAll('line').data(yt).join('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', ys).attr('y2', ys);
  svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(xs).tickValues(xt).tickSizeOuter(0));
  svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(ys).tickValues(yt).tickFormat(o.yfmt || f0).tickSizeOuter(0)).call((g) => g.select('.domain').remove());
  svg.append('text').attr('x', (m.l + W - m.r) / 2).attr('y', H - 6).attr('text-anchor', 'middle').text(o.xlab);
  svg.append('text').attr('transform', `translate(12,${(m.t + H - m.b) / 2}) rotate(-90)`).attr('text-anchor', 'middle').text(o.ylab);
  if (o.frontier && o.frontier.length > 1) {
    const f = [...o.frontier].sort((a, b) => b.x - a.x); // fastest first: a staircase down-left
    svg.append('path').attr('fill', 'none').style('stroke', 'var(--fg-3)').attr('stroke-width', 1.5).style('stroke-dasharray', '4 4')
      .attr('d', d3.line().curve(d3.curveStepAfter).x((p) => xs(p.x)).y((p) => ys(p.y))(f.slice().reverse()));
  }
  // 95% ranges as thin vertical whiskers behind the dots
  svg.append('g').selectAll('line').data(pts.filter((p) => p.lo != null)).join('line').attr('x1', (p) => xs(p.x)).attr('x2', (p) => xs(p.x)).attr('y1', (p) => ys(p.lo)).attr('y2', (p) => ys(p.hi))
    .style('stroke', (p) => colorOf(p.id)).attr('stroke-width', 2).style('opacity', 0.45);
  const g = svg.append('g').selectAll('g').data(pts).join('g').attr('transform', (p) => `translate(${xs(p.x)},${ys(p.y)})`).style('cursor', 'pointer').style('opacity', (p) => (p.dim ? 0.6 : 1))
    .on('click', (_, p) => { location.hash = `#/model/${p.id}`; });
  g.append('circle').attr('r', (p) => (isRing(p.id) ? 6.5 : 8)).style('fill', (p) => (isRing(p.id) ? 'var(--panel)' : colorOf(p.id))).style('stroke', (p) => (isRing(p.id) ? colorOf(p.id) : 'var(--panel)')).attr('stroke-width', (p) => (isRing(p.id) ? 3 : 2));
  // place each label beside its dot, trying right/left and small vertical shifts so labels never overlap
  // each other or another dot; the first free spot wins (dots near the top are placed first)
  const P = pts.map((p) => ({ p, x: xs(p.x), y: ys(p.y), w: p.name.length * 6.8 + 4 }));
  const boxes = P.map((q) => ({ x0: q.x - 9, x1: q.x + 9, y0: q.y - 9, y1: q.y + 9 }));
  const hit = (b) => b.x0 < m.l || b.x1 > W - 2 || b.y0 < 0 || b.y1 > H - m.b + 6 || boxes.some((q) => b.x0 < q.x1 && b.x1 > q.x0 && b.y0 < q.y1 && b.y1 > q.y0);
  const place = new Map();
  for (const q of [...P].sort((a, b) => a.y - b.y)) {
    let best = null;
    for (const dy of [0, -15, 15, -30, 30, -45, 45]) {
      for (const side of q.x > W - 140 ? [-1, 1] : [1, -1]) {
        const x0 = side > 0 ? q.x + 12 : q.x - 12 - q.w;
        const b = { x0, x1: x0 + q.w, y0: q.y + dy - 7, y1: q.y + dy + 7 };
        if (!hit(b)) { best = { side, dy, b }; break; }
      }
      if (best) break;
    }
    best ||= { side: q.x > W - 140 ? -1 : 1, dy: 0, b: null };
    if (best.b) boxes.push(best.b);
    place.set(q.p, best);
  }
  g.append('line').attr('class', 'lead').attr('x1', 0).attr('y1', 0).attr('x2', (p) => place.get(p).side * 10).attr('y2', (p) => place.get(p).dy)
    .style('stroke', 'var(--fg-3)').style('stroke-width', 1).style('display', (p) => (place.get(p).dy ? null : 'none'));
  g.append('text').attr('class', 'lbl').attr('x', (p) => place.get(p).side * 12).attr('y', (p) => place.get(p).dy).attr('text-anchor', (p) => (place.get(p).side > 0 ? 'start' : 'end')).attr('dy', '0.32em').text((p) => p.name);
  g.selectAll('circle').raise();
  g.append('title').text((p) => p.title);
}

function scatter(el, rows, xc, yc) {
  const pts = rows.map((r) => ({ id: r.best.run.meta.model.id, name: r.best.run.meta.model.name, x: r.best.catScores[xc.id], y: r.best.catScores[yc.id],
    title: `${r.best.run.meta.model.name}: ${xc.name} ${f0(r.best.catScores[xc.id])}, ${yc.name} ${f0(r.best.catScores[yc.id])}` }));
  scatterPts(el, pts, { aria: `Scatter: ${xc.name} score against ${yc.name} score for each model`, xlab: `${xc.name} score →`, ylab: `${yc.name} score →` });
}

// ---------- shared bits ----------
const modelCell = (meta) => `<div class="model">${dot(meta.model.id, 'span')}<div><div class="nm">${esc(meta.model.name)}</div><div class="org">${esc(meta.model.org)} · ${esc(meta.model.precision)} · ${esc(meta.model.size)}</div></div></div>`;
const scoreCell = (s, color) => `<div class="scorecell"><span class="n">${f0(s)}</span><span class="bar"><i style="width:${Math.max(0, Math.min(100, s))}%;background:${color}"></i></span></div>`;
const catRanks = (sc) => Object.fromEntries(CATEGORIES.map((c) => [c.id, new Map(leaderboard(sc, c.id).map((r) => [r.best.run.meta.model.id, r.rank]))]));
const presetName = () => PRESETS.find((p) => p.id === S.preset)?.name || 'Custom';

function controlsHtml() {
  const w = S.weights;
  const ttftOpts = [0.25, 0.5, 1, 2, 5].map((v) => `<option value="${v}"${v === S.slo.ttft ? ' selected' : ''}>${secs(v)}</option>`).join('');
  const tpsOpts = [5, 10, 15, 20, 30, 40].map((v) => `<option value="${v}"${v === S.slo.tps ? ' selected' : ''}>${v} tok/s</option>`).join('');
  return `<div class="controls">
    <div class="pills" role="group" aria-label="Use case"><span class="label">Rank for</span>
      ${PRESETS.map((p) => `<button class="pill" type="button" data-preset="${p.id}" aria-pressed="${S.preset === p.id}" data-info="preset-${p.id}">${esc(p.name)}</button>`).join('')}
      ${S.preset === 'custom' ? '<button class="pill" type="button" aria-pressed="true">Custom</button>' : ''}
    </div>
    <details class="adj"${S.adjustOpen ? ' open' : ''}><summary>Adjust weights and targets</summary>
      <div class="card"><div class="adjust">
        ${CATEGORIES.map((c) => `<div class="slider"><label for="w-${c.id}"><span>${esc(c.name)} ${info(c.id)}</span><span class="num">${w[c.id]}</span></label><input id="w-${c.id}" type="range" min="0" max="100" step="5" value="${w[c.id]}" data-w="${c.id}"></div>`).join('')}
        <div class="slider"><label for="slo-ttft"><span>Answer must start within ${info('slo')}</span></label><select id="slo-ttft" data-slo="ttft">${ttftOpts}</select></div>
        <div class="slider"><label for="slo-tps"><span>Each person gets at least</span></label><select id="slo-tps" data-slo="tps">${tpsOpts}</select></div>
      </div><p class="tiny" style="margin-top:10px">Weights are relative; they need not add up to 100. Targets decide the "users within target" metric in Capacity.</p></div>
    </details>
  </div>`;
}
for (const p of PRESETS) TERMS[`preset-${p.id}`] = { t: p.name, d: p.why, f: `weights ${CATEGORIES.map((c) => `${c.short} ${p.weights[c.id]}`).join(' · ')}; target ≤ ${secs(p.slo.ttft)} and ≥ ${p.slo.tps} tok/s` };

function bindControls(rerender) {
  app.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => { const p = PRESETS.find((x) => x.id === b.dataset.preset); S.preset = p.id; S.weights = { ...p.weights }; S.slo = { ...p.slo }; syncHash(); rerender(); }));
  app.querySelectorAll('[data-w]').forEach((r) => r.addEventListener('input', () => { S.weights[r.dataset.w] = +r.value; S.preset = 'custom'; r.previousElementSibling.querySelector('.num').textContent = r.value; }));
  app.querySelectorAll('[data-w]').forEach((r) => r.addEventListener('change', () => { syncHash(); rerender(); }));
  app.querySelectorAll('[data-slo]').forEach((s) => s.addEventListener('change', () => { S.slo[s.dataset.slo] = +s.value; S.preset = 'custom'; syncHash(); rerender(); }));
  const det = app.querySelector('details.adj'); if (det) det.addEventListener('toggle', () => { S.adjustOpen = det.open; });
}

// ---------- page: leaderboard ----------
function pageBoard() {
  const sc = scored();
  const rows = leaderboard(sc, S.cat);
  const ranks = catRanks(sc);
  const reqs = d3.sum(D.runs, requestCount);
  const last = D.runs.reduce((a, r) => (r.meta.date > a ? r.meta.date : a), '');
  const cat = CATEGORIES.find((c) => c.id === S.cat);
  const metrics = cat ? METRICS.filter((m) => m.cat === cat.id) : [];
  const head = S.cat === 'overall'
    ? CATEGORIES.map((c) => `<th class="r">${esc(c.name)} ${info(c.id)}</th>`).join('')
    : metrics.map((m) => `<th class="r">${esc(m.name)} ${info(m.id)}</th>`).join('');
  const shownRows = pageOf('board', rows);
  const body = shownRows.map((r) => {
    const b = r.best, id = b.run.meta.model.id;
    const cells = S.cat === 'overall'
      ? CATEGORIES.map((c) => { const s = b.catScores[c.id]; if (isNaN(s)) return `<td class="r"><span class="heat pend" data-info="pending">…<small>pending</small></span></td>`; return `<td class="r"><span class="heat h${heatLevel(s)}" data-info="${c.id}" data-extra="${esc(b.run.meta.model.name)}: ${f0(s)} (#${ranks[c.id].get(id)} of ${rows.length})">${f0(s)}<small>#${ranks[c.id].get(id)}</small></span></td>`; }).join('')
      : metrics.map((m) => { const v = b.values[m.id], isBest = v === b.best[m.id]; if (isNaN(v)) return `<td class="r small muted">pending ${info('pending')}</td>`; return `<td class="r num">${fmt(m, v)} ${isBest ? '<span class="badge best">best</span>' : `<span class="badge">${f0(b.metricScores[m.id])}</span>`}</td>`; }).join('');
    return `<tr class="click" data-model="${esc(id)}" tabindex="0"><td class="rank">${medal(r.rank)}</td><td>${modelCell(b.run.meta)}</td><td>${scoreCell(r.score, colorOf(id))}</td>${cells}<td class="r num">${r.runs.length}</td></tr>`;
  }).join('');
  const sx = S.scx || 'resp', sy = S.scy || 'cap';
  const qReady = sc[0]?.qualityReady, qDone = D.models.filter((m) => latestEval(m.id)).length;
  app.innerHTML = `
    <h1>Which open model serves best on one GPU?</h1>
    <p class="lede">Every benchmark run of open-weight models served with vLLM on one RTX PRO 6000, scored against the best result on the board. Pick what matters to you and the ranking updates.</p>
    <div class="stats">
      <div class="stat"><div class="v num">${D.models.length}</div><div class="k">models</div></div>
      <div class="stat"><div class="v num">${D.runs.length}</div><div class="k">runs</div></div>
      <div class="stat"><div class="v num">${f0(reqs)}</div><div class="k">requests measured</div></div>
      <div class="stat"><div class="v">${last ? dateFmt(last) : '—'}</div><div class="k">latest run</div></div>
    </div>
    ${controlsHtml()}
    <section class="section">
      <div class="tabs" role="tablist" aria-label="Rank by">
        <button class="tab" role="tab" data-cat="overall" aria-selected="${S.cat === 'overall'}">Overall</button>
        ${CATEGORIES.map((c) => `<button class="tab" role="tab" data-cat="${c.id}" aria-selected="${S.cat === c.id}">${esc(c.name)}</button>`).join('')}
      </div>
      <p class="small muted" style="margin:10px 0 12px">${S.cat === 'overall' ? `Ranked for <b>${esc(presetName())}</b>. Category cells show each score and its rank; hover for details.${qReady ? '' : ` <b>Quality</b> is shown but not yet counted in the score: it joins once every model has been evaluated (${qDone} of ${D.models.length} so far).`}` : esc(cat.what)} Click a row for the model's full results.</p>
      <div class="tablewrap"><table>
        <thead><tr><th class="rank">#</th><th>Model</th><th>Score ${info('score')}</th>${head}<th class="r">Runs ${info('runs')}</th></tr></thead>
        <tbody>${body}</tbody></table></div>
      ${pagerHtml('board', rows.length)}
    </section>
    <section class="section grid2">
      <div class="card">
        <div class="section-head" style="margin:0"><div><h2>Where each model stands</h2><p class="small muted">Category scores of each model's best run${rows.length > PER ? ', for the models on this page of the table' : ''}. Click a dot to open the model.</p></div>
          <div class="vs"><select class="select" id="scx" aria-label="Horizontal axis">${CATEGORIES.map((c) => `<option value="${c.id}"${c.id === sx ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select><span class="x">×</span>
          <select class="select" id="scy" aria-label="Vertical axis">${CATEGORIES.map((c) => `<option value="${c.id}"${c.id === sy ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div></div>
        <div class="chart" id="scatter"></div>
      </div>
      <div class="card">
        <h2>What is measured</h2><p class="small muted">Three serving tests per run, each step with brand-new prompts so nothing comes from cache, plus one quality eval per model. Nine metrics feed five categories.</p>
        <div style="margin-top:12px">${CATEGORIES.map((c) => `<div style="padding:9px 0;border-bottom:1px solid var(--line)"><h3>${esc(c.name)} ${info(c.id)}</h3><p class="small muted">${METRICS.filter((m) => m.cat === c.id).map((m) => `${esc(m.name)} ${info(m.id)}`).join(' · ')}</p></div>`).join('')}</div>
        <p class="small" style="margin-top:12px"><a href="#/method">How the tests and scores work →</a> · <a href="#/quality">Quality results →</a></p>
      </div>
    </section>`;
  bindControls(pageBoard);
  bindPagers(app, pageBoard);
  app.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => { S.cat = b.dataset.cat; syncHash(); pageBoard(); }));
  app.querySelectorAll('tr[data-model]').forEach((tr) => {
    const go = () => { location.hash = `#/model/${tr.dataset.model}`; };
    tr.addEventListener('click', (e) => { if (!e.target.closest('button')) go(); });
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
  const drawSc = () => scatter(app.querySelector('#scatter'), shownRows.filter((r) => !isNaN(r.best.catScores[S.scx || 'resp']) && !isNaN(r.best.catScores[S.scy || 'cap'])), CATEGORIES.find((c) => c.id === (S.scx || 'resp')), CATEGORIES.find((c) => c.id === (S.scy || 'cap')));
  app.querySelector('#scx').addEventListener('change', (e) => { S.scx = e.target.value; drawSc(); });
  app.querySelector('#scy').addEventListener('change', (e) => { S.scy = e.target.value; drawSc(); });
  drawSc();
  redraw = drawSc;
}

const stepsOf = (...tables) => [...new Set(tables.flat().map((r) => num(r.users)).filter((x) => x > 0))].sort((a, b) => a - b);
const maxOf = (tables) => d3.max(tables.flat(), (r) => num(r.users));

// ---------- page: model ----------
function detailCharts(run, color) {
  const meta = run.meta;
  const capX = d3.max(run.users, (r) => num(r.peak_running));
  const hasCap = run.users.some((r) => num(r.peak_waiting) > 0 && num(r.peak_kv_cache_pct) > 95);
  const capRef = hasCap ? [{ x: capX, label: `cap ≈ ${capX} at once` }] : [];
  const ticksU = stepsOf(run.users), ticksL = stepsOf(run.longdocs);
  const C = [
    ['Speed each person sees', 'tokens/s, by people sending requests at once', (el) => lineChart(el, { x: 'users', xlog: true, xticks: ticksU, refs: capRef, aria: 'Tokens per second each person sees by number of users', tipTitle: (x) => `${x} users`, tipFmt: (v) => `${f0(v)} tok/s`, series: [{ rows: run.users, key: 'per_user_tok_s_p50', label: 'Typical', color }, { rows: run.users, key: 'per_user_tok_s_p90_slowest', label: 'Slowest 10%', color, dash: true }] }), 'stat'],
    ['Total output of the server', 'tokens/s, all users together', (el) => lineChart(el, { x: 'users', xlog: true, xticks: ticksU, left: 54, refs: capRef, aria: 'Total tokens per second by number of users', tipTitle: (x) => `${x} users`, tipFmt: (v) => `${f0(v)} tok/s`, series: [{ rows: run.users, key: 'total_output_tok_s', label: 'Total', color, end: (p) => `${f0(p.y)} tok/s` }] })],
    ['Time until the answer starts', 'seconds, by people sending requests at once, log scale', (el) => lineChart(el, { x: 'users', xlog: true, xticks: ticksU, ylog: true, yfmt: secAxis, refs: capRef, aria: 'Seconds until the answer starts by number of users', tipTitle: (x) => `${x} users`, tipFmt: secs, series: [{ rows: run.users, key: 'ttft_s_p50', label: 'Typical', color }, { rows: run.users, key: 'ttft_s_p90', label: 'Slowest 10%', color, dash: true }] }), 'stat'],
    ['Inside the server during the users test', 'requests, sampled every second', (el) => { const rows = run.timeline.filter((r) => String(r.phase).startsWith('users')); if (!rows.length) { el.textContent = 'No samples.'; return; } const t0 = num(rows[0].seconds); rows.forEach((r) => { r.min = (num(r.seconds) - t0) / 60; }); lineChart(el, { x: 'min', left: 44, dots: false, xfmt: (v) => `${f0(v)} min`, aria: 'Requests running and waiting over time', tipTitle: (x, r) => (r ? `${String(r.phase).replace('users c=', '')} users, ${f1(x)} min in` : `${f1(x)} min`), tipFmt: f0, series: [{ rows, key: 'running', label: 'Being processed', color }, { rows, key: 'waiting', label: 'Waiting in line', color, dash: true }] }); }, 'queue'],
    ['Time until the answer starts, by prompt length', 'seconds, one user, log scales', (el) => lineChart(el, { x: 'prompt_tokens', xlog: true, ylog: true, xticks: 'data', xfmt: tokFmt, yfmt: secAxis, aria: 'Seconds until the answer starts by prompt length', tipTitle: (x) => `${tokFmt(x)}-token prompt`, tipFmt: secs, series: [{ rows: run.context, key: 'ttft_s_p50', label: 'Start after', color, end: (p) => secs(p.y) }] })],
    ['Writing speed by prompt length', 'tokens/s once the answer starts', (el) => lineChart(el, { x: 'prompt_tokens', xlog: true, xticks: 'data', xfmt: tokFmt, aria: 'Writing speed by prompt length', tipTitle: (x) => `${tokFmt(x)}-token prompt`, tipFmt: (v) => `${f0(v)} tok/s`, series: [{ rows: run.context, key: 'per_user_tok_s_p50', label: 'Writing speed', color }] })],
    ['32K-token documents: speed each person sees', 'tokens/s, median', (el) => lineChart(el, { x: 'users', xlog: true, xticks: ticksL, aria: 'Speed per person with 32K prompts', tipTitle: (x) => `${x} users, 32K prompts`, tipFmt: (v) => `${f0(v)} tok/s`, series: [{ rows: run.longdocs, key: 'per_user_tok_s_p50', label: 'Typical', color }] })],
    ['32K-token documents: time until the answer starts', 'seconds, log scale', (el) => lineChart(el, { x: 'users', xlog: true, xticks: ticksL, ylog: true, yfmt: secAxis, aria: 'Time to first token with 32K prompts', tipTitle: (x) => `${x} users, 32K prompts`, tipFmt: secs, series: [{ rows: run.longdocs, key: 'ttft_s_p50', label: 'Typical', color }, { rows: run.longdocs, key: 'ttft_s_p90', label: 'Slowest 10%', color, dash: true }] }), 'stat'],
  ];
  const keyFor = (k) => (k === 'stat' ? `<div class="key"><span><i style="border-color:${color}"></i>Typical (median)</span><span><i class="dash" style="border-color:${color}"></i>Slowest 10% ${info('p90')}</span></div>` : k === 'queue' ? `<div class="key"><span><i style="border-color:${color}"></i>Being processed</span><span><i class="dash" style="border-color:${color}"></i>Waiting in line</span></div>` : '');
  const notes = meta.notes || {};
  const html = `
    <div class="section"><h2>How it behaves with more users</h2><p class="small muted">Real ChatGPT conversations (ShareGPT), about 260 tokens in and 200 out, at 1 to ${f0(maxOf([run.users]))} users sending requests at the same moment.</p>
      <div class="grid2" style="margin-top:12px">${C.slice(0, 4).map(([t, s, , k], i) => `<div class="card"><h3>${t}</h3><p class="tiny">${s}</p><div class="chart" data-c="${i}"></div>${keyFor(k)}</div>`).join('')}</div>
      ${notes.capacity ? `<p class="note">${esc(notes.capacity)}</p>` : ''}</div>
    <div class="section"><h2>Longer prompts</h2><p class="small muted">One user, synthetic prompts of exact length, 256 tokens written each.</p>
      <div class="grid2" style="margin-top:12px">${C.slice(4, 6).map(([t, s, , k], i) => `<div class="card"><h3>${t}</h3><p class="tiny">${s}</p><div class="chart" data-c="${i + 4}"></div>${keyFor(k)}</div>`).join('')}</div>
      ${notes.context ? `<p class="note">${esc(notes.context)}</p>` : ''}</div>
    <div class="section"><h2>Users who each send a 32K-token document</h2><p class="small muted">Synthetic 32,768-token prompts, 512 tokens written each, at 1 to ${f0(maxOf([run.longdocs]))} users.</p>
      <div class="grid2" style="margin-top:12px">${C.slice(6).map(([t, s, , k], i) => `<div class="card"><h3>${t}</h3><p class="tiny">${s}</p><div class="chart" data-c="${i + 6}"></div>${keyFor(k)}</div>`).join('')}</div>
      ${notes.longdocs ? `<p class="note">${esc(notes.longdocs)}</p>` : ''}</div>`;
  return { html, draw: (root) => C.forEach(([, , fn], i) => fn(root.querySelector(`[data-c="${i}"]`))) };
}

function pageModel(id, runId) {
  const sc = scored();
  const mine = sc.filter((s) => s.run.meta.model.id === id);
  if (!mine.length) { app.innerHTML = `<a class="back" href="#/">← Leaderboard</a><p>No runs for “${esc(id)}”.</p>`; return; }
  const board = leaderboard(sc);
  const ranks = catRanks(sc);
  const row = board.find((r) => r.best.run.meta.model.id === id);
  const cur = mine.find((s) => s.run.meta.run_id === runId) || row.best;
  const meta = cur.run.meta, color = colorOf(id);
  const charts = detailCharts(cur.run, color);
  const breakdown = CATEGORIES.map((c) => isNaN(cur.catScores[c.id]) ? `<div class="cat"><div class="cathead"><h3>${esc(c.name)} ${info(c.id)}</h3><span class="small muted">pending ${info('pending')}</span></div></div>` : `<div class="cat"><div class="cathead"><h3>${esc(c.name)} ${info(c.id)}</h3><span><span class="badge">#${ranks[c.id].get(id)} of ${board.length}</span> <span class="n">${f0(cur.catScores[c.id])}</span></span></div>
    ${METRICS.filter((m) => m.cat === c.id).map((m) => { const v = cur.values[m.id], b = cur.best[m.id]; return `<div class="mrow"><span class="nm">${esc(m.name)} ${info(m.id)}</span><span class="mbar" data-info="${m.id}" data-extra="${esc(`${fmt(m, v)} vs best ${fmt(m, b)} → ${f0(cur.metricScores[m.id])}`)}"><i style="width:${Math.min(100, cur.metricScores[m.id])}%;background:${color}"></i></span><span class="val">${fmt(m, v)}</span></div>`; }).join('')}</div>`).join('');
  app.innerHTML = `
    <a class="back" href="#/">← Leaderboard</a>
    <div class="mhead">
      <div><div class="title">${dot(id)}<h1 style="margin:0">${esc(meta.model.name)}</h1></div>
        <p class="muted" style="margin-top:6px">${esc(meta.model.org)} · ${esc(meta.model.size)} · ${esc(meta.model.precision)} · ${esc(meta.model.license)} · up to ${tokFmt(meta.model.max_context)} tokens</p>
        <div class="chips">${CATEGORIES.filter((c) => !isNaN(cur.catScores[c.id])).map((c) => { const r = ranks[c.id].get(id); return `<span class="chip">${r === 1 ? '🏆 ' : ''}#${r} ${esc(c.name)}</span>`; }).join('')}</div></div>
      <div style="text-align:right"><div class="tiny">Overall · ${esc(presetName())} ${info('score')}</div><div class="big">${f0(cur.overall)}</div><div class="small muted">#${row.rank} of ${board.length} models</div></div>
    </div>
    ${mine.length > 1 ? `<div class="pills" style="margin-top:16px"><span class="label">Run</span>${mine.map((s) => `<a class="pill" href="#/model/${esc(id)}/${esc(s.run.meta.run_id)}" aria-pressed="${s === cur}">${dateFmt(s.run.meta.date)} · ${f0(s.overall)}</a>`).join('')}</div>` : ''}
    <div class="grid2 section">
      <div class="card breakdown"><h2>Score breakdown</h2><p class="small muted">Bars show each metric's score against the best run on the board; hover a bar for the numbers.</p>${breakdown}</div>
      <div class="card"><h2>This run</h2>
        <dl class="kv" style="margin-top:10px">
          <dt>Run</dt><dd class="num small">${esc(meta.run_id)}</dd>
          <dt>Date</dt><dd>${esc(new Date(meta.date).toUTCString().replace(':00 GMT', ' UTC'))}</dd>
          <dt>Hardware</dt><dd>${esc(meta.hardware)}</dd>
          <dt>Engine</dt><dd>${esc(meta.engine)}</dd>
          <dt>Requests</dt><dd class="num">${f0(requestCount(cur.run))} · ${f1(cur.success * 100)}% succeeded</dd>
          <dt>Tests</dt><dd>${esc(meta.tests)}</dd>
        </dl>
        <h3 style="margin-top:14px">Settings</h3><ul class="plain">${meta.settings.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>
        <p class="small" style="margin-top:14px"><a href="${esc(meta.source)}">Raw results and logs ↗</a> · <a href="${esc(meta.model.hf)}">Model card ↗</a> · <a href="#/compare/${esc(id)}">Compare →</a></p>
      </div>
    </div>
    ${qualitySection(id)}
    ${codingSection(id)}
    ${charts.html}`;
  const draw = () => charts.draw(app);
  draw(); redraw = draw;
}

// ---------- page: compare ----------
function pageCompare(a, b) {
  const sc = scored();
  const board = leaderboard(sc);
  if (board.length < 2) { app.innerHTML = '<h1>Compare</h1><p class="muted">Compare needs at least two models on the board.</p>'; return; }
  const ids = board.map((r) => r.best.run.meta.model.id);
  if (!ids.includes(a)) a = ids[0];
  if (!ids.includes(b) || b === a) b = ids.find((x) => x !== a);
  const A = board.find((r) => r.best.run.meta.model.id === a).best, B = board.find((r) => r.best.run.meta.model.id === b).best;
  const cA = colorOf(a), cB = colorOf(b), nA = A.run.meta.model.name, nB = B.run.meta.model.name;
  const opt = (sel) => board.map((r) => { const m = r.best.run.meta.model; return `<option value="${esc(m.id)}"${m.id === sel ? ' selected' : ''}>${esc(m.name)}</option>`; }).join('');
  const winner = (m) => { const va = A.values[m.id], vb = B.values[m.id]; if (isNaN(va) || isNaN(vb)) return 0; if (!(va > 0) && !(vb > 0)) return 0; if (va === vb) return 0; const aWins = m.better === 'low' ? va < vb : va > vb; return aWins ? 1 : 2; };
  const ratio = (m) => { const va = A.values[m.id], vb = B.values[m.id]; if (!(va > 0) || !(vb > 0) || va === vb) return ''; const r = m.better === 'low' ? Math.max(va, vb) / Math.min(va, vb) : Math.max(va, vb) / Math.min(va, vb); return `${d3.format('.2~f')(r)}×`; };
  const catWins = CATEGORIES.map((c) => ({ c, d: A.catScores[c.id] - B.catScores[c.id] }));
  const winsA = catWins.filter((x) => x.d > 0.5).map((x) => x.c.name), winsB = catWins.filter((x) => x.d < -0.5).map((x) => x.c.name);
  const list = (xs) => (xs.length > 1 ? xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1] : xs[0]);
  const verdict = `${A.overall >= B.overall ? `<b>${esc(nA)}</b> ranks higher for ${esc(presetName())} (${f0(A.overall)} vs ${f0(B.overall)}).` : `<b>${esc(nB)}</b> ranks higher for ${esc(presetName())} (${f0(B.overall)} vs ${f0(A.overall)}).`} ${winsA.length ? `${esc(nA)} leads on ${esc(list(winsA))}` : ''}${winsA.length && winsB.length ? '; ' : ''}${winsB.length ? `${esc(nB)} leads on ${esc(list(winsB))}` : ''}.`;
  const rowsHtml = CATEGORIES.map((c) => `<tr><th colspan="4" style="position:static">${esc(c.name)} ${info(c.id)} <span class="num" style="float:right">${sc0(A.catScores[c.id])} · ${sc0(B.catScores[c.id])}</span></th></tr>` + METRICS.filter((m) => m.cat === c.id).map((m) => { const w = winner(m); return `<tr><td>${esc(m.name)} ${info(m.id)}</td><td class="r num${w === 1 ? ' win' : ''}">${fmt(m, A.values[m.id])}</td><td class="r num${w === 2 ? ' win' : ''}">${fmt(m, B.values[m.id])}</td><td class="r small muted">${ratio(m)}</td></tr>`; }).join('')).join('');
  const same = cA === cB; // models 8 apart share a colour: draw the second one dashed with hollow points
  const two = (key, rowsKey) => [{ rows: A.run[rowsKey], key, label: nA, color: cA }, { rows: B.run[rowsKey], key, label: nB, color: cB, dash: same }];
  const ticksU = stepsOf(A.run.users, B.run.users), ticksL = stepsOf(A.run.longdocs, B.run.longdocs);
  const charts = [
    ['Speed each person sees', 'tokens/s, by users at once', (el) => lineChart(el, { x: 'users', xlog: true, xticks: ticksU, aria: 'Compare speed per person', tipTitle: (x) => `${x} users`, tipFmt: (v) => `${f0(v)} tok/s`, series: two('per_user_tok_s_p50', 'users') })],
    ['Total output of the server', 'tokens/s, all users together', (el) => lineChart(el, { x: 'users', xlog: true, xticks: ticksU, left: 54, aria: 'Compare total output', tipTitle: (x) => `${x} users`, tipFmt: (v) => `${f0(v)} tok/s`, series: two('total_output_tok_s', 'users') })],
    ['Time until the answer starts', 'seconds, median, log scale', (el) => lineChart(el, { x: 'users', xlog: true, xticks: ticksU, ylog: true, yfmt: secAxis, aria: 'Compare time to first token by users', tipTitle: (x) => `${x} users`, tipFmt: secs, series: two('ttft_s_p50', 'users') })],
    ['Time until the answer starts, by prompt length', 'seconds, one user, log scales', (el) => lineChart(el, { x: 'prompt_tokens', xlog: true, ylog: true, xticks: [1024, 8192, 32768, 131072, 1000000], xfmt: tokFmt, yfmt: secAxis, aria: 'Compare time to first token by prompt length', tipTitle: (x) => `${tokFmt(x)}-token prompt`, tipFmt: secs, series: two('ttft_s_p50', 'context').map((s) => ({ ...s, end: (p) => secs(p.y) })) })],
    ['32K-token documents: requests at once', 'peak requests being processed', (el) => lineChart(el, { x: 'users', xlog: true, xticks: ticksL, aria: 'Compare concurrent long documents', tipTitle: (x) => `${x} users, 32K prompts`, tipFmt: f0, series: two('peak_running', 'longdocs') })],
    ['32K-token documents: time until the answer starts', 'seconds, median, log scale', (el) => lineChart(el, { x: 'users', xlog: true, xticks: ticksL, ylog: true, yfmt: secAxis, aria: 'Compare time to first token with 32K prompts', tipTitle: (x) => `${x} users, 32K prompts`, tipFmt: secs, series: two('ttft_s_p50', 'longdocs') })],
  ];
  const cmpKey = `<div class="key"><span><i style="border-color:${cA}"></i>${esc(nA)}</span><span><i${same ? ' class="dash"' : ''} style="border-color:${cB}"></i>${esc(nB)}</span></div>`;
  app.innerHTML = `
    <h1>Compare</h1>
    <div class="vs" style="margin-top:10px">${dot(a)}<select class="select" id="ca" aria-label="First model">${opt(a)}</select><span class="x">vs</span>${dot(b)}<select class="select" id="cb" aria-label="Second model">${opt(b)}</select></div>
    <p class="verdict">${verdict}</p>
    ${controlsHtml()}
    <div class="section">
      <div class="tablewrap"><table><thead><tr><th>Metric</th><th class="r">${dot(a)} ${esc(nA)}</th><th class="r">${dot(b)} ${esc(nB)}</th><th class="r">Gap</th></tr></thead><tbody>
        <tr><td><b>Overall</b> ${info('score')}</td><td class="r num${A.overall > B.overall ? ' win' : ''}"><b>${f0(A.overall)}</b></td><td class="r num${B.overall > A.overall ? ' win' : ''}"><b>${f0(B.overall)}</b></td><td></td></tr>
        ${rowsHtml}</tbody></table></div>
      <div class="grid2" style="margin-top:16px">${charts.slice(0, 2).map(([t, s], i) => `<div class="card"><h3>${t}</h3><p class="tiny">${s}</p><div class="chart" data-c="${i}"></div>${cmpKey}</div>`).join('')}</div>
    </div>
    <div class="grid2 section">${charts.slice(2).map(([t, s], i) => `<div class="card"><h3>${t}</h3><p class="tiny">${s}</p><div class="chart" data-c="${i + 2}"></div>${cmpKey}</div>`).join('')}</div>`;
  bindControls(() => pageCompare(a, b));
  app.querySelector('#ca').addEventListener('change', (e) => { location.hash = `#/compare/${e.target.value}/${b === e.target.value ? a : b}`; });
  app.querySelector('#cb').addEventListener('change', (e) => { location.hash = `#/compare/${a === e.target.value ? b : a}/${e.target.value}`; });
  const draw = () => charts.forEach(([, , fn], i) => fn(app.querySelector(`[data-c="${i}"]`)));
  draw(); redraw = draw;
}

// ---------- quality (MMLU-Pro) ----------
const SUBJ_SHORT = { biology: 'Bio', business: 'Bus', chemistry: 'Chem', 'computer science': 'CS', economics: 'Econ', engineering: 'Eng', health: 'Health', history: 'Hist', law: 'Law', math: 'Math', other: 'Other', philosophy: 'Phil', physics: 'Phys', psychology: 'Psych' };
const subjName = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const latestEval = (id) => D.evals.filter((e) => e.meta.model_id === id).at(-1) || null;
const evalTime = (q) => (q.wall_seconds >= 60 ? `${f1(q.wall_seconds / 60)} min` : `${f0(q.wall_seconds)} s`);
// models with a finished eval, best first; pending models after them in board order
function qualityRows() {
  const done = D.models.map((m) => ({ m, e: latestEval(m.id) })).filter((x) => x.e).sort((a, b) => b.e.meta.accuracy - a.e.meta.accuracy);
  let rank = 0, prev = null;
  done.forEach((x, i) => { const k = x.e.meta.correct; if (k !== prev) { rank = i + 1; prev = k; } x.rank = rank; });
  const pending = D.models.filter((m) => !latestEval(m.id)).map((m) => ({ m, e: null }));
  return { done, pending };
}
const ciBar = (e, color, lo = 0, hi = 1) => {
  const L = (v) => `${(100 * (v - lo)) / (hi - lo)}%`;
  return `<span class="cibar" data-info="ci" data-extra="${esc(`${pct(e.meta.accuracy)} (95% range ${pct(e.meta.ci95[0])}–${pct(e.meta.ci95[1])})`)}"><i class="rng" style="left:${L(e.meta.ci95[0])};width:calc(${L(e.meta.ci95[1])} - ${L(e.meta.ci95[0])});background:${color}"></i><i class="pt" style="left:${L(e.meta.accuracy)};background:${color}"></i></span>`;
};

function qualitySection(id) {
  const e = latestEval(id);
  if (!e) return `<section class="section card"><h2>Answer quality · MMLU-Pro ${info('mmlu_pro')}</h2><p class="small muted" style="margin-top:6px">This model's MMLU-Pro eval has not finished yet. Results appear here, on the <a href="#/quality">Quality page</a> and in the overall score as soon as it does.</p></section>`;
  const { done } = qualityRows();
  const me = done.find((x) => x.m.id === id), q = e.meta, color = colorOf(id);
  const subs = e.subjects.slice().sort((a, b) => b.accuracy - a.accuracy);
  return `<section class="section card"><div class="section-head" style="margin:0"><div><h2>Answer quality · MMLU-Pro ${info('mmlu_pro')}</h2>
      <p class="small muted">${f0(q.questions)} questions, 10 options each, thinking off. Random guessing scores 10%.</p></div>
      <div style="text-align:right"><div class="big">${pct(q.accuracy)}</div><div class="small muted">#${me.rank} of ${done.length} evaluated · 95% range ${pct(q.ci95[0])}–${pct(q.ci95[1])} ${info('ci')}</div></div></div>
    <div class="grid2" style="margin-top:14px">
      <div>${subs.map((r) => `<div class="mrow"><span class="nm">${esc(subjName(r.subject))} <span class="tiny">${r.correct}/${r.questions}</span></span><span class="mbar" data-info="ci" data-extra="${esc(`${subjName(r.subject)}: ${pct(+r.accuracy)} of ${r.questions} (95% range ${pct(+r.ci_low)}–${pct(+r.ci_high)})`)}"><i style="width:${100 * r.accuracy}%;background:${color}"></i></span><span class="num small">${pct(+r.accuracy)}</span></div>`).join('')}</div>
      <dl class="kv">
        <dt>Correct</dt><dd class="num">${f0(q.correct)} of ${f0(q.questions)}</dd>
        <dt>Tokens per answer ${info('tpa')}</dt><dd class="num">${f0(q.output_tokens_mean)}</dd>
        <dt>No answer found</dt><dd class="num">${f0(q.unparsed)}${q.truncated ? ` (${f0(q.truncated)} hit the ${tokFmt(q.max_tokens)}-token limit)` : ''}</dd>
        <dt>Time for all ${f0(q.questions)}</dt><dd>${evalTime(q)} at ${q.concurrency} at once</dd>
        <dt>Settings</dt><dd class="small">${q.settings.map(esc).join('<br>')}</dd>
        <dt>Data</dt><dd class="small"><a href="#/quality/answers?m=${esc(id)}">Browse answers →</a> · <a href="${esc(q.source)}">every reply with reasoning ↗</a></dd>
      </dl></div></section>`;
}

function pageQuality(sub) {
  const { done, pending } = qualityRows();
  const sc = scored();
  const board = leaderboard(scoreRuns(D.runs, { weights: { ...S.weights, qual: 0 }, slo: S.slo })); // serving only, so speed and quality stay separate axes
  const subjects = done.length ? done[0].e.subjects.map((r) => r.subject) : Object.keys(SUBJ_SHORT);
  const lo = Math.max(0, Math.floor((d3.min(done, (x) => x.e.meta.ci95[0]) ?? 0.3) * 10) / 10 - 0.05), hi = Math.min(1, Math.ceil((d3.max(done, (x) => x.e.meta.ci95[1]) ?? 0.8) * 10) / 10 + 0.02);
  const last = D.evals.reduce((a, e) => (e.meta.date > a ? e.meta.date : a), '');
  const qList = pageOf('quality', [...done, ...pending]), qDone = qList.filter((x) => x.e), qPend = qList.filter((x) => !x.e);
  const rowsHtml = qDone.map((x) => { const q = x.e.meta, color = colorOf(x.m.id); return `<tr class="click" data-model="${esc(x.m.id)}" tabindex="0">
      <td class="rank">${medal(x.rank)}</td><td>${modelCell({ model: x.m })}</td>
      <td class="num"><b>${pct(q.accuracy)}</b></td>
      <td style="min-width:200px">${ciBar(x.e, color, lo, hi)}<div class="tiny num">${pct(q.ci95[0])} – ${pct(q.ci95[1])}</div></td>
      <td class="r num">${f0(q.correct)}</td><td class="r num">${f0(q.output_tokens_mean)}</td><td class="r num">${f0(q.unparsed)}</td><td class="r small">${evalTime(q)}</td></tr>`; }).join('')
    + qPend.map((x) => `<tr class="pendrow"><td class="rank">–</td><td>${modelCell({ model: x.m })}</td><td colspan="6" class="small muted">pending: the eval runs one model at a time and results appear as each finishes ${info('pending')}</td></tr>`).join('');
  const heat = qDone.map((x) => `<tr><td>${modelCell({ model: x.m })}</td><td class="r"><span class="heat h${accLevel(100 * x.e.meta.accuracy)}">${f0(100 * x.e.meta.accuracy)}</span></td>${subjects.map((sj) => { const r = x.e.subjects.find((y) => y.subject === sj); if (!r) return '<td></td>'; const a = 100 * r.accuracy; const bestA = d3.max(done, (y) => +(y.e.subjects.find((z) => z.subject === sj)?.accuracy || 0)); return `<td class="r"><span class="heat h${accLevel(a)}${+r.accuracy === bestA && done.length > 1 ? ' top' : ''}" data-info="ci" data-extra="${esc(`${x.m.name}, ${subjName(sj)}: ${f1(a)}% (${r.correct} of ${r.questions}; 95% range ${pct(+r.ci_low)}–${pct(+r.ci_high)})`)}">${f0(a)}</span></td>`; }).join('')}</tr>`).join('');
  const axes = [{ id: 'overall', name: 'Serving overall' }, ...CATEGORIES.filter((c) => c.id !== 'qual')];
  const ax = axes.find((a) => a.id === S.qx) || axes[0];
  app.innerHTML = `
    <h1>How good are the answers?</h1>
    <p class="lede">${sub === 'coding' ? 'Real bug fixes: each model works alone in a terminal on 50 GitHub issues, and the projects\' own tests decide. Results are added as each model finishes.' : 'The same 2,000 MMLU-Pro questions for every model on the board, served by the same vLLM setup as the speed tests, thinking off. Results are added as each model finishes.'}</p>
    ${sub === 'coding' ? '' : `<div class="stats">
      <div class="stat"><div class="v num">${done.length} <span class="muted" style="font-size:.6em">of ${D.models.length}</span></div><div class="k">models evaluated</div></div>
      <div class="stat"><div class="v num">2,000</div><div class="k">questions per model</div></div>
      <div class="stat"><div class="v num">${f0(d3.sum(done, (x) => x.e.meta.questions))}</div><div class="k">answers graded</div></div>
      <div class="stat"><div class="v">${last ? dateFmt(last) : '—'}</div><div class="k">latest eval</div></div>
    </div>`}
    <div class="tabs section" role="tablist" aria-label="Quality view">
      <a class="tab" role="tab" href="#/quality" aria-selected="${sub !== 'answers' && sub !== 'coding'}">Knowledge · MMLU-Pro</a>
      <a class="tab" role="tab" href="#/quality/answers" aria-selected="${sub === 'answers'}">Browse answers</a>
      <a class="tab" role="tab" href="#/quality/coding" aria-selected="${sub === 'coding'}">Coding · SWE-bench</a>
    </div>
    <div id="qbody"></div>`;
  const body = app.querySelector('#qbody');
  if (sub === 'answers') { answerBrowser(body, done); redraw = () => {}; return; }
  if (sub === 'coding') { codingPage(body); redraw = () => {}; return; }
  body.innerHTML = `
    <section class="section">
      <p class="small muted" style="margin:0 0 12px">MMLU-Pro accuracy ${info('mmlu_pro')} with its 95% range ${info('ci')}. Overlapping ranges mean the sample cannot separate the two models. Click a row for the model's page.</p>
      <div class="tablewrap"><table>
        <thead><tr><th class="rank">#</th><th>Model</th><th>Accuracy</th><th>95% range ${info('ci')}</th><th class="r">Correct</th><th class="r">Tokens per answer ${info('tpa')}</th><th class="r">No answer</th><th class="r">Time</th></tr></thead>
        <tbody>${rowsHtml}</tbody></table></div>
      ${pagerHtml('quality', done.length + pending.length)}
    </section>
    <section class="section grid2">
      <div class="card">
        <div class="section-head" style="margin:0"><div><h2>Speed vs quality</h2><p class="small muted">Serving score (current weights, quality left out) against accuracy${done.length + pending.length > PER ? ' for the models on this page of the table' : ''}. The dashed line joins models no one on the board beats on both ${info('frontier')}.</p></div>
          <select class="select" id="qx" aria-label="Speed axis">${axes.map((a) => `<option value="${a.id}"${a.id === ax.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>
        <div class="chart" id="qscatter">${done.length ? '' : '<p class="muted small">No results yet.</p>'}</div>
      </div>
      <div class="card">
        <h2>What this measures</h2>
        <p class="small muted">MMLU-Pro is a harder, 10-option version of MMLU: graduate-level knowledge and multi-step reasoning across 14 subjects. Each model reasons step by step and ends with "the answer is (X)".</p>
        <ul class="plain" style="margin-top:10px">
          <li>2,000 of the 12,032 test questions, the same for every model, split by subject in proportion to the full set.</li>
          <li>Greedy decoding, up to 8,192 tokens per answer, thinking switched off (gpt-oss: lowest reasoning effort).</li>
          <li>Feeds the <b>Quality</b> category of the leaderboard: accuracy ÷ best accuracy × 100.</li>
          <li>Random guessing scores 10%; ±2 points is within the noise of a 2,000-question sample.</li>
        </ul>
        <p class="small" style="margin-top:12px"><a href="#/quality/answers">Browse every question and answer →</a> · <a href="#/method">How it works →</a></p>
      </div>
    </section>
    <section class="section card"><h2>By subject</h2><p class="small muted">Accuracy in each subject (%)${done.length + pending.length > PER ? ', for the models on this page of the table above' : ''}. Darker is better; an outline marks the best model on the board in each subject. Hover for the number of questions and the 95% range, which is wide for small subjects (about ±8 points for 120 questions).</p>
      <div class="tablewrap" style="margin-top:10px"><table class="subj"><thead><tr><th>Model</th><th class="r">All</th>${subjects.map((sj) => `<th class="r" title="${esc(subjName(sj))}">${esc(SUBJ_SHORT[sj] || sj)}</th>`).join('')}</tr></thead><tbody>${heat || `<tr><td colspan="16" class="muted small">No results on this page yet.</td></tr>`}</tbody></table></div>
      ${pagerHtml('quality', done.length + pending.length)}
    </section>`;
  bindPagers(body, () => pageQuality(sub));
  body.querySelectorAll('tr[data-model]').forEach((tr) => {
    const go = () => { location.hash = `#/model/${tr.dataset.model}`; };
    tr.addEventListener('click', (e) => { if (!e.target.closest('button')) go(); });
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
  const drawQ = () => {
    if (!done.length) return;
    const a = axes.find((x) => x.id === (S.qx || 'overall'));
    const pts = done.map((x) => { const r = board.find((b) => b.best.run.meta.model.id === x.m.id); const sx = a.id === 'overall' ? r.best.overall : r.best.catScores[a.id]; const q = x.e.meta;
      return { id: x.m.id, name: x.m.name, x: sx, y: 100 * q.accuracy, lo: 100 * q.ci95[0], hi: 100 * q.ci95[1], title: `${x.m.name}: ${a.name} ${f0(sx)}, MMLU-Pro ${pct(q.accuracy)}` }; });
    const front = pts.filter((p) => !pts.some((o) => o !== p && o.x >= p.x && o.y >= p.y && (o.x > p.x || o.y > p.y)));
    pts.forEach((p) => { p.dim = !front.includes(p); });
    const onPage = new Set(qDone.map((x) => x.m.id)), shown = pts.filter((p) => onPage.has(p.id));
    const ylo = Math.floor(d3.min(pts, (p) => p.lo) / 10) * 10, yhi = Math.ceil(d3.max(pts, (p) => p.hi) / 10) * 10;
    if (!shown.length) { app.querySelector('#qscatter').innerHTML = '<p class="muted small">No results on this page yet.</p>'; return; }
    scatterPts(app.querySelector('#qscatter'), shown, { aria: `Scatter: ${a.name} score against MMLU-Pro accuracy`, xlab: `${a.name} score →`, ylab: 'MMLU-Pro accuracy % →',
      ydom: [ylo, yhi], yticks: d3.range(ylo, yhi + 1, 10), frontier: front });
  };
  app.querySelector('#qx').addEventListener('change', (e) => { S.qx = e.target.value; drawQ(); });
  drawQ(); redraw = drawQ;
}

// ---------- quality: answer browser ----------
const QCACHE = { questions: null, answers: new Map() };
const parseCsvRows = (text) => { const [h, ...ls] = text.trim().split(/\r?\n/); const cols = h.split(','); return ls.filter(Boolean).map((l) => { const v = l.split(','); return Object.fromEntries(cols.map((c, i) => [c, v[i] ?? ''])); }); };
async function loadAnswers(done) {
  if (!QCACHE.questions) {
    const t = await fetch('evals/questions/mmlu-pro-sample2000.jsonl').then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); });
    QCACHE.questions = t.trim().split('\n').map((l) => JSON.parse(l));
  }
  await Promise.all(done.filter((x) => !QCACHE.answers.has(x.e.meta.eval_id)).map((x) => fetch(`evals/${x.e.meta.eval_id}/answers.csv`).then((r) => r.text()).then((t) => {
    QCACHE.answers.set(x.e.meta.eval_id, new Map(parseCsvRows(t).map((r) => [+r.question_id, r])));
  })));
}
const LET = 'ABCDEFGHIJ';
async function answerBrowser(el, done) {
  if (!done.length) { el.innerHTML = '<p class="muted section">No results yet.</p>'; return; }
  el.innerHTML = '<p class="muted section">Loading questions and answers…</p>';
  try { await loadAnswers(done); } catch (e) { console.error(e); el.innerHTML = '<p class="err section">Could not load the answers. Try reloading the page.</p>'; return; }
  const q0 = new URLSearchParams(location.hash.split('?')[1] || '');
  const F = S.ab ||= { subj: 'all', show: 'all', text: '', page: 0, model: q0.get('m') || '' };
  if (q0.get('m')) F.model = q0.get('m');
  const subjects = [...new Set(QCACHE.questions.map((q) => q.category))].sort();
  const picks = (q) => done.map((x) => ({ x, a: QCACHE.answers.get(x.e.meta.eval_id).get(q.question_id) }));
  const render = () => {
    const t = F.text.trim().toLowerCase();
    let list = QCACHE.questions.filter((q) => (F.subj === 'all' || q.category === F.subj) && (!t || q.question.toLowerCase().includes(t)));
    list = list.filter((q) => {
      const p = picks(q), right = p.filter((y) => y.a?.correct === '1').length;
      if (F.model) { const mine = p.find((y) => y.x.m.id === F.model); if (F.show === 'wrong' && mine?.a?.correct === '1') return false; if (F.show === 'right' && mine?.a?.correct !== 'True') return false; }
      else { if (F.show === 'wrong' && right !== 0) return false; if (F.show === 'right' && right !== p.length) return false; }
      if (F.show === 'split' && (right === 0 || right === p.length)) return false;
      return true;
    });
    const per = 20, pages = Math.max(1, Math.ceil(list.length / per)); F.page = Math.min(F.page, pages - 1);
    const shown = list.slice(F.page * per, F.page * per + per);
    const pageIds = new Set(pageOf('answers', done).map((x) => x.m.id));
    const pk = (q) => picks(q).filter((y) => pageIds.has(y.x.m.id));
    const whoLbl = F.model ? D.models.find((m) => m.id === F.model)?.name : 'every model';
    el.querySelector('#ablist').innerHTML = `<p class="small muted" style="margin:12px 0">${f0(list.length)} question${list.length === 1 ? '' : 's'}${F.show === 'split' ? ' where the models disagree' : F.show === 'wrong' ? ` ${esc(whoLbl)} got wrong` : F.show === 'right' ? ` ${esc(whoLbl)} got right` : ''}. Click one for the options and who picked what.</p>
      ${shown.map((q) => { const p = pk(q); return `<details class="qa"><summary><span class="chip">${esc(subjName(q.category))}</span><span class="qt">${esc(q.question.trim().slice(0, 220))}${q.question.trim().length > 220 ? '…' : ''}</span>
        <span class="picks"><span class="pick ans" title="Correct answer">✓ ${esc(q.answer)}</span>${p.map((y) => `<span class="pick ${y.a?.correct === '1' ? 'ok' : 'no'}" title="${esc(`${y.x.m.name}: ${y.a?.pred || 'no answer'}${y.a?.correct === '1' ? ' ✓' : ' ✗'}`)}">${dot(y.x.m.id, 'i')}${esc(y.a?.pred || '–')}</span>`).join('')}</span></summary>
        <div class="qbody"><p style="white-space:pre-wrap">${esc(q.question.trim())}</p>
          <ol class="opts">${q.options.map((o, i) => { const who = p.filter((y) => y.a?.pred === LET[i]); return `<li class="${LET[i] === q.answer ? 'right' : ''}"><b>${LET[i]}.</b> ${esc(o)} ${LET[i] === q.answer ? '<span class="badge best">correct</span>' : ''} ${who.map((y) => `<span class="chip">${dot(y.x.m.id, 'i')}${esc(y.x.m.name)}</span>`).join(' ')}</li>`; }).join('')}</ol>
          ${p.filter((y) => !y.a?.pred).length ? `<p class="tiny">No answer found: ${p.filter((y) => !y.a?.pred).map((y) => esc(y.x.m.name)).join(', ')}</p>` : ''}
          <p class="tiny">Question ${q.question_id} · source ${esc(q.src)} · full replies with reasoning: ${p.map((y) => `<a href="${esc(y.x.e.meta.source)}">${esc(y.x.m.name)} ↗</a>`).join(' · ')}</p></div></details>`; }).join('')}
      <div class="pager"><button class="pill" type="button" data-pg="-1" ${F.page === 0 ? 'disabled' : ''}>← Previous</button><span class="small muted">Page ${F.page + 1} of ${pages}</span><button class="pill" type="button" data-pg="1" ${F.page >= pages - 1 ? 'disabled' : ''}>Next →</button></div>`;
    el.querySelectorAll('[data-pg]').forEach((b) => b.addEventListener('click', () => { F.page += +b.dataset.pg; render(); el.scrollIntoView({ block: 'start' }); }));
    el.querySelector('#abkey').innerHTML = `${pageOf('answers', done).map((x) => `<span>${dot(x.m.id, 'i')}${esc(x.m.name)}</span>`).join('')}<span class="muted">· letter = the model's pick, <b class="okc">green</b> right, <b class="noc">red</b> wrong</span>`;
    el.querySelector('#abpg').innerHTML = pagerHtml('answers', done.length);
    bindPagers(el.querySelector('#abpg'), render);
  };
  el.innerHTML = `<div class="abbar section">
      <input class="select" id="abq" type="search" placeholder="Search questions" value="${esc(F.text)}" aria-label="Search questions">
      <select class="select" id="abs" aria-label="Subject"><option value="all">All subjects</option>${subjects.map((sj) => `<option value="${esc(sj)}"${sj === F.subj ? ' selected' : ''}>${esc(subjName(sj))}</option>`).join('')}</select>
      <select class="select" id="abm" aria-label="Model"><option value="">Every model</option>${done.map((x) => `<option value="${esc(x.m.id)}"${x.m.id === F.model ? ' selected' : ''}>${esc(x.m.name)}</option>`).join('')}</select>
      <select class="select" id="abw" aria-label="Show"><option value="all">All questions</option><option value="split"${F.show === 'split' ? ' selected' : ''}>Models disagree</option><option value="wrong"${F.show === 'wrong' ? ' selected' : ''}>Got wrong</option><option value="right"${F.show === 'right' ? ' selected' : ''}>Got right</option></select>
    </div>
    <div class="key small" id="abkey" style="margin-top:10px"></div>
    <div id="abpg"></div>
    <div id="ablist"></div>
    <p class="tiny" style="margin-top:14px">Questions from MMLU-Pro (TIGER-Lab, MIT licence).</p>`;
  let tm;
  el.querySelector('#abq').addEventListener('input', (e) => { clearTimeout(tm); tm = setTimeout(() => { F.text = e.target.value; F.page = 0; render(); }, 200); });
  el.querySelector('#abs').addEventListener('change', (e) => { F.subj = e.target.value; F.page = 0; render(); });
  el.querySelector('#abm').addEventListener('change', (e) => { F.model = e.target.value; F.page = 0; render(); });
  el.querySelector('#abw').addEventListener('change', (e) => { F.show = e.target.value; F.page = 0; render(); });
  render();
}

// ---------- quality: coding (SWE-bench Verified Mini) ----------
const SWE_OUT = { resolved: 'ok', 'tests failed': 'no', 'patch failed to apply': 'no', 'no patch': 'no', 'not run': 'na' };
// A model can have one valid run per mode (text: one command per reply in a fenced block; tools: a
// bash tool through the API's tool calling). bench shows each model's best run and names its mode.
const sweMode = (r) => r.meta.mode || 'text';
const MODE_LBL = { text: 'text', tools: 'tool calls' };
const modeTag = (r) => `<span class="badge" data-info="swe_mode">${MODE_LBL[sweMode(r)] || sweMode(r)}</span>`;
const sweRunsOf = (id) => D.swe.runs.filter((r) => r.meta.model_id === id);
const latestSwe = (id) => sweRunsOf(id).reduce((b, r) => (!b || r.meta.resolved > b.meta.resolved || (r.meta.resolved === b.meta.resolved && r.meta.date > b.meta.date) ? r : b), null);
const otherSwe = (id) => { const best = latestSwe(id); const byMode = new Map(); for (const r of sweRunsOf(id)) if (r !== best && sweMode(r) !== sweMode(best)) byMode.set(sweMode(r), r); return [...byMode.values()]; };
const minFmt = (s) => (s >= 3600 ? `${f1(s / 3600)} h` : `${f0(s / 60)} min`);
function wilsonCi(k, n, z = 1.96) { if (!n) return [0, 0]; const p = k / n, d = 1 + (z * z) / n, c = (p + (z * z) / (2 * n)) / d, h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d; return [c - h, c + h]; }
function sweRows() {
  const done = D.models.map((m) => ({ m, r: latestSwe(m.id) })).filter((x) => x.r).sort((a, b) => b.r.meta.resolved - a.r.meta.resolved || a.r.meta.agent_seconds - b.r.meta.agent_seconds);
  let rank = 0, prev = null;
  done.forEach((x, i) => { if (x.r.meta.resolved !== prev) { rank = i + 1; prev = x.r.meta.resolved; } x.rank = rank; });
  return { done, pending: D.models.filter((m) => !latestSwe(m.id)) };
}
const DIFFS = ['<15 min fix', '15 min - 1 hour', '1-4 hours', '>4 hours'];
const DIFF_LBL = { '<15 min fix': '< 15 min', '15 min - 1 hour': '15 min–1 h', '1-4 hours': '1–4 h', '>4 hours': '> 4 h' };

function codingSection(id) {
  const r = latestSwe(id);
  if (!r) return '';
  const q = r.meta, color = colorOf(id), [lo, hi] = wilsonCi(q.resolved, q.tasks);
  return `<section class="section card"><div class="section-head" style="margin:0"><div><h2>Coding · SWE-bench Verified Mini ${info('swe')}</h2>
      <p class="small muted">${q.tasks} real GitHub issues (Django, Sphinx), fixed by the model alone in a terminal and graded by the projects' own tests.</p></div>
      <div style="text-align:right"><div class="big">${q.resolved}<span class="muted" style="font-size:.5em"> of ${q.tasks}</span></div><div class="small muted">${modeTag(r)} ${otherSwe(id).map((o) => `(${MODE_LBL[sweMode(o)]}: ${o.meta.resolved})`).join(' ')} · ${f0(100 * q.resolved / q.tasks)}% resolved · 95% range ${f0(100 * lo)}–${f0(100 * hi)}% ${info('swe_ci')}</div></div></div>
    <div class="grid2" style="margin-top:14px"><div>${DIFFS.filter((d) => q.by_difficulty?.[d]).map((d) => { const b = q.by_difficulty[d]; return `<div class="mrow"><span class="nm">${DIFF_LBL[d]} fixes <span class="tiny">${b.resolved}/${b.tasks}</span></span><span class="mbar"><i style="width:${(100 * b.resolved) / b.tasks}%;background:${color}"></i></span><span class="num small">${f0((100 * b.resolved) / b.tasks)}%</span></div>`; }).join('')}</div>
      <dl class="kv"><dt>Steps per task</dt><dd class="num">${f0(q.median_steps)} (median)</dd><dt>Output tokens per task</dt><dd class="num">${f0(q.output_tokens / q.tasks)}</dd>
        <dt>Time for all ${q.tasks}</dt><dd>${minFmt(q.agent_seconds)} with ${q.workers} at once</dd><dt>Settings</dt><dd class="small">${q.settings.map(esc).join('<br>')}</dd>
        <dt>Data</dt><dd class="small"><a href="#/quality/coding">All coding results →</a> · <a href="${esc(q.source)}">every conversation and test log ↗</a></dd></dl></div></section>`;
}

function codingPage(el) {
  const { done, pending } = sweRows();
  const intro = `<p class="small muted" style="margin:0 0 12px">Can the model, working alone in a terminal, fix a real bug in a real open-source project well enough that the project's own tests pass? ${info('swe')} 50 GitHub issues from SWE-bench Verified Mini (25 Django, 25 Sphinx); the agent is mini-SWE-agent (a shell and nothing else), the task container has no network, and the official SWE-bench grader runs the hidden tests. Each model is shown with its best mode ${info('swe_mode')}. ${done.length} of ${D.models.length} models evaluated.</p>`;
  if (!done.length) {
    el.innerHTML = `<section class="section">${intro}<div class="card"><h3>First results pending</h3><p class="small muted">Runs go one model at a time and appear here as each finishes. An earlier Qwen4-35B-A3B run scored 48 of 50 but is not counted: its task containers could reach the internet, and in 33 of the 50 tasks the agent downloaded code from upstream (the real fix commits, later releases). Every run shown here has the container network switched off.</p></div></section>`;
    return;
  }
  const sList = pageOf('swe', [...done, ...pending.map((m) => ({ m, r: null }))]), sDone = sList.filter((x) => x.r), sPend = sList.filter((x) => !x.r).map((x) => x.m);
  const table = sDone.map((x) => { const q = x.r.meta, [lo, hi] = wilsonCi(q.resolved, q.tasks), color = colorOf(x.m.id); return `<tr class="click" data-model="${esc(x.m.id)}" tabindex="0">
      <td class="rank">${medal(x.rank)}</td><td>${modelCell({ model: x.m })}</td>
      <td class="num"><b>${q.resolved}</b> <span class="muted">of ${q.tasks}</span> ${modeTag(x.r)}${otherSwe(x.m.id).map((o) => `<div class="tiny">${MODE_LBL[sweMode(o)] || sweMode(o)}: ${o.meta.resolved} of ${o.meta.tasks}</div>`).join('')}</td>
      <td style="min-width:180px">${ciBar({ meta: { accuracy: q.resolved / q.tasks, ci95: [lo, hi] } }, color)}<div class="tiny num">${f0(100 * lo)}% – ${f0(100 * hi)}%</div></td>
      ${DIFFS.map((d) => { const b = q.by_difficulty?.[d]; return `<td class="r num small">${b ? `${b.resolved}/${b.tasks}` : '—'}</td>`; }).join('')}
      <td class="r num">${x.r.results.filter((y) => y.exit_status === 'RepeatedFormatError').length}</td><td class="r num">${f0(q.median_steps)}</td><td class="r num">${tokFmt(q.output_tokens / q.tasks)}</td><td class="r small">${minFmt(q.agent_seconds)}</td></tr>`; }).join('')
    + sPend.map((m) => `<tr class="pendrow"><td class="rank">–</td><td>${modelCell({ model: m })}</td><td colspan="10" class="small muted">not run yet</td></tr>`).join('');
  const byTask = D.swe.tasks.map((t) => ({ t, solved: done.filter((x) => x.r.results.find((y) => y.instance_id === t.instance_id)?.result === 'resolved').length,
    cells: sDone.map((x) => ({ x, r: x.r.results.find((y) => y.instance_id === t.instance_id) })) }));
  const F = S.swe ||= { sort: 'repo' };
  const sorted = byTask.slice().sort((a, b) => (F.sort === 'hard' ? a.solved - b.solved || a.t.instance_id.localeCompare(b.t.instance_id) : a.t.instance_id.localeCompare(b.t.instance_id)));
  const grid = sorted.map(({ t, cells }) => `<tr><td style="white-space:normal;min-width:280px"><div class="small"><b>${esc(t.issue_title)}</b></div><div class="tiny">${esc(t.instance_id)} · ${esc(DIFF_LBL[t.difficulty] || t.difficulty)} fix · ${esc(t.created_at)}</div></td>
      ${cells.map(({ x, r }) => { const cls = SWE_OUT[r?.result] || 'na'; const tip = r ? `${x.m.name}: ${r.result}${r.detail ? ` (${r.detail})` : ''}; ${r.steps} steps, ${tokFmt(+r.output_tokens)} output tokens, ${secs(+r.wall_s)}` : `${x.m.name}: not run`;
        return `<td class="r"><a class="swe ${cls}" href="${esc(x.r.meta.conv_base)}/${esc(t.instance_id)}.md" title="${esc(tip)}" aria-label="${esc(tip)}">${cls === 'ok' ? '✓' : cls === 'no' ? '✗' : '–'}</a></td>`; }).join('')}</tr>`).join('');
  el.innerHTML = `<section class="section">${intro}
      <div class="tablewrap"><table>
        <thead><tr><th class="rank">#</th><th>Model</th><th>Resolved · mode ${info('swe_mode')}</th><th>95% range ${info('swe_ci')}</th>${DIFFS.map((d) => `<th class="r">${DIFF_LBL[d]}</th>`).join('')}<th class="r">Stopped on format ${info('swe_fmt')}</th><th class="r">Steps ${info('swe_steps')}</th><th class="r">Tokens / task</th><th class="r">Time</th></tr></thead>
        <tbody>${table}</tbody></table></div>
      ${pagerHtml('swe', done.length + pending.length)}
      <div class="card" style="margin-top:14px"><h3>Read the gap below Qwen4 with care</h3>
        <p class="small muted">In text mode the model must put exactly one shell command per reply in a fenced block; three wrong replies in a row stop the task with no patch. Much of the spread is this format, not coding: tasks stopped on format were 49 of 50 for gpt-oss-20b, 29 for Qwen3.6-35B-A3B, 27 for gpt-oss-120b and 13 for Gemma-4-26B-A4B, against 5 for Qwen4. Qwen3.5-9B is the exception: it kept the format and lost mostly on the tests (26 patches failed them). Runs that use the API's tool calling instead avoid this reply format; gpt-oss failed its tool-calling trial (it calls its own trained patch editor with arguments the harness does not accept), so no tool-calling runs are shown yet. <a href="https://github.com/quirq-gates/llm-server-rtx-pro-6000/blob/e3297aa/benchmarks/swe/README.md#runs-so-far">Each model's failures, explained ↗</a></p></div>
      <p class="tiny" style="margin-top:8px">Difficulty columns: resolved of the tasks the SWE-bench annotators thought a human needs that long for. Time: the whole run, ${done[0].r.meta.workers} tasks at once on one GPU.</p>
    </section>
    <section class="section card"><div class="section-head" style="margin:0"><div><h2>Every task</h2><p class="small muted">✓ resolved, ✗ not (hover for why)${done.length + pending.length > PER ? '; columns are the models on this page of the table above, and "hardest first" counts every model' : ''}. Click a mark to read the model's whole conversation for that task.</p></div>
      <select class="select" id="swes" aria-label="Sort tasks"><option value="repo">By task id</option><option value="hard"${F.sort === 'hard' ? ' selected' : ''}>Hardest first (fewest models solve it)</option></select></div>
      <div class="tablewrap" style="margin-top:10px"><table class="swegrid"><thead><tr><th>Issue</th>${sDone.map((x) => `<th class="r">${dot(x.m.id, 'span')} ${esc(x.m.name)}<div class="tiny" style="font-weight:400">${MODE_LBL[sweMode(x.r)]}</div></th>`).join('')}</tr></thead><tbody>${grid}</tbody></table></div>
      ${pagerHtml('swe', done.length + pending.length)}
      <p class="tiny" style="margin-top:10px">Tasks from SWE-bench Verified (MIT licence), the 50-task Mini subset.</p></section>`;
  bindPagers(el, () => codingPage(el));
  el.querySelector('#swes').addEventListener('change', (e) => { F.sort = e.target.value; codingPage(el); });
  el.querySelectorAll('tr[data-model]').forEach((tr) => {
    const go = () => { location.hash = `#/model/${tr.dataset.model}`; };
    tr.addEventListener('click', (e) => { if (!e.target.closest('button')) go(); });
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
}

// ---------- page: runs ----------
function pageRuns() {
  const sc = scored();
  const sorted = sc.slice().sort((x, y) => (S.sortRuns === 'score' ? y.overall - x.overall : y.run.meta.date.localeCompare(x.run.meta.date)));
  app.innerHTML = `
    <h1>Every run</h1>
    <p class="lede">Each run is one full benchmark of one model on this machine. Runs are never overwritten; a model's best run under the current weights is the one the leaderboard shows.</p>
    ${controlsHtml()}
    <div class="section tablewrap"><table>
      <thead><tr><th>Run</th><th>Model</th><th><button class="thb" data-sort="date">Date ${S.sortRuns === 'date' ? '↓' : ''}</button></th><th>Engine and settings</th><th class="r">Requests</th><th class="r">Succeeded</th><th class="r"><button class="thb" data-sort="score">Score ${S.sortRuns === 'score' ? '↓' : ''}</button> ${info('score')}</th><th>Data</th></tr></thead>
      <tbody>${pageOf('runs', sorted).map((s) => { const m = s.run.meta, id = m.model.id; return `<tr>
        <td class="num small"><a href="#/model/${esc(id)}/${esc(m.run_id)}">${esc(m.run_id.split('__')[1] || m.run_id)}</a></td>
        <td>${modelCell(m)}</td>
        <td class="small">${dateFmt(m.date)}</td>
        <td class="small muted" style="white-space:normal;min-width:260px">${esc(m.engine)}<br>${esc(m.settings.slice(0, 2).join('; '))}</td>
        <td class="r num">${f0(requestCount(s.run))}</td>
        <td class="r num">${f1(s.success * 100)}%</td>
        <td>${scoreCell(s.overall, colorOf(id))}</td>
        <td class="small"><a href="${esc(m.source)}">raw ↗</a> · ${['users', 'context', 'longdocs'].map((t) => `<a href="runs/${esc(m.run_id)}/${t}.csv" download>${t}.csv</a>`).join(' · ')}</td></tr>`; }).join('')}</tbody></table></div>
    ${pagerHtml('runs', sorted.length, 'runs')}
    <div class="card section"><h2>Add a run</h2><p class="small muted">Run <code>benchmarks/perf/run_perf.sh</code> and <code>analyze.py</code> in the benchmark repo, then copy the run's <code>summary/*.csv</code> to <code>runs/&lt;model&gt;__&lt;timestamp&gt;/</code> in this repo with a <code>meta.json</code> like the existing ones, and rebuild. It joins the board and every score updates.</p></div>`;
  bindControls(pageRuns);
  bindPagers(app, pageRuns);
  app.querySelectorAll('[data-sort]').forEach((b) => b.addEventListener('click', () => { S.sortRuns = b.dataset.sort; pageRuns(); }));
  redraw = () => {};
}

// ---------- page: method ----------
function pageMethod() {
  const sc = scored();
  const models = leaderboard(sc).map((r) => r.best);
  const jm = S.jModel && models.find((s) => s.run.meta.model.id === S.jModel) ? S.jModel : models[0].run.meta.model.id;
  const steps = stepsOf(models.find((s) => s.run.meta.model.id === jm).run.users);
  const ju = S.jUsers ?? 4;
  const mid = S.mMetric || 'slo_users';
  const m = METRICS.find((x) => x.id === mid);
  const p = PRESETS.find((x) => x.id === S.preset);
  app.innerHTML = `
    <h1>How it works</h1>
    <p class="lede">What each test does, what one request goes through, and exactly how the scores are worked out, using the runs on the board.</p>

    <section class="section"><h2>The three tests</h2><p class="small muted">Every run uses the same tests, steps and random seeds; each step uses brand-new prompts, so nothing is served from cache (the worst case: every user sends something new).</p>
      <div class="grid3" style="margin-top:12px">
        <div class="card"><h3>1 · Many users</h3><p class="small muted">Real ChatGPT conversations (ShareGPT), about 260 tokens in and 200 out. 1, 2, 4 … ${f0(maxOf(D.runs.map((r) => r.users)))} people send requests at the same moment (runs differ in how far they go); each step sends 3× that many requests (at least 24).</p><p class="small" style="margin-top:8px">Feeds: ${METRICS.filter((x) => x.test === 'users').map((x) => `${esc(x.name)} ${info(x.id)}`).join(', ')}</p></div>
        <div class="card"><h3>2 · Longer prompts</h3><p class="small muted">One user, synthetic prompts of exactly 1K, 8K, 32K, 131K, 262K, 524K and 1M tokens, or up to the model's limit, 256 tokens written each.</p><p class="small" style="margin-top:8px">Feeds: ${METRICS.filter((x) => x.test === 'context').map((x) => `${esc(x.name)} ${info(x.id)}`).join(', ')}</p></div>
        <div class="card"><h3>3 · Long documents</h3><p class="small muted">32,768-token prompts, 512 tokens written, at 1, 4, 16 … ${f0(maxOf(D.runs.map((r) => r.longdocs)))} users: how many people can each work on a long document at once.</p><p class="small" style="margin-top:8px">Feeds: ${METRICS.filter((x) => x.test === 'longdocs').map((x) => `${esc(x.name)} ${info(x.id)}`).join(', ')}</p></div>
      </div></section>

    <section class="section card"><h2>Follow one request</h2><p class="small muted">Pick a model and how many people are sending requests at the same moment. The bar shows where the typical request's time goes, from the users test.</p>
      <div class="vs" style="margin-top:12px"><select class="select" id="jm" aria-label="Model">${models.map((s) => `<option value="${esc(s.run.meta.model.id)}"${s.run.meta.model.id === jm ? ' selected' : ''}>${esc(s.run.meta.model.name)}</option>`).join('')}</select>
        <label class="small muted" for="ju" style="display:flex;gap:10px;align-items:center;flex:1;min-width:240px">Users at once <input id="ju" type="range" min="0" max="${steps.length - 1}" step="1" value="${steps.indexOf(ju)}" style="flex:1;accent-color:var(--fg)"> <b class="num" id="juv">${ju}</b></label></div>
      <div class="journey" id="journey"></div></section>

    <section class="section"><h2>How scores are worked out</h2>
      <div class="grid2" style="margin-top:12px">
        <div class="card"><h3>1 · Each metric, against the best</h3><p class="small muted">The best run on the board gets 100. Others get a share of it:</p>
          <div class="formula" style="margin-top:8px">higher is better: value ÷ best × 100<br>lower is better: best ÷ value × 100<br>counts (users, prompt length): log₂(1+value) ÷ log₂(1+best) × 100</div>
          <p class="small muted" style="margin-top:8px">Counts use a log scale so that doubling is worth the same anywhere: serving 64 users instead of 32 counts as much as 512 instead of 256.</p><p class="small muted" style="margin-top:8px">Equal footing: the users and long-documents tests are scored only up to ${f0(sc[0].limits.users)} and ${f0(sc[0].limits.longdocs)} users, the most every run on the board was tested at. Charts show every step.</p></div>
        <div class="card"><h3>2 · Categories, then the overall score</h3><p class="small muted">A category is the mean of its metrics. The overall score weights the five categories by the use case, then multiplies by the share of requests that succeeded.</p>
          <div class="formula" style="margin-top:8px">overall = (Σ weight × category ÷ Σ weight) × success rate</div>
          <p class="small muted" style="margin-top:8px">Now: <b>${esc(presetName())}</b> — ${CATEGORIES.map((c) => `${esc(c.short)} ${S.weights[c.id]}`).join(' · ')}; target: start within ${secs(S.slo.ttft)} at ≥ ${S.slo.tps} tok/s each. ${p ? esc(p.why) : ''}</p></div>
      </div>
      <div class="card section"><div class="section-head" style="margin:0"><div><h3>Worked example</h3><p class="small muted">Pick a metric to see every run's value and score.</p></div>
        <select class="select" id="mm" aria-label="Metric">${METRICS.map((x) => `<option value="${x.id}"${x.id === mid ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
        <p class="small" style="margin-top:8px">${esc(m.what)}</p>
        <div class="tablewrap" style="margin-top:10px"><table><thead><tr><th>Run</th><th class="r">Value</th><th class="r">Best on board</th><th>Formula</th><th class="r">Score</th></tr></thead><tbody>
          ${pageOf('method', sc).map((s) => { const v = s.values[m.id], b = s.best[m.id]; const f = m.better === 'low' ? `${fmt(m, b)} ÷ ${fmt(m, v)}` : m.scale === 'log' ? `log₂(1+${f0(v)}) ÷ log₂(1+${f0(b)})` : `${fmt(m, v)} ÷ ${fmt(m, b)}`; return `<tr><td>${modelCell(s.run.meta)}</td><td class="r num">${fmt(m, v)}</td><td class="r num">${fmt(m, b)}</td><td class="num small muted">${f} × 100</td><td class="r num"><b>${f0(s.metricScores[m.id])}</b></td></tr>`; }).join('')}
        </tbody></table></div>
        ${pagerHtml('method', sc.length, 'runs')}
        ${m.id === 'slo_users' ? `<p class="small muted" style="margin-top:8px">With the current targets (start within ${secs(S.slo.ttft)}, at least ${S.slo.tps} tok/s each). Change them under "Adjust" on the leaderboard and this table changes.</p>` : ''}</div>
    </section>

    <section class="section card"><h2>The quality eval</h2>
      <p class="small muted">Each model answers the same 2,000 questions from <a href="https://huggingface.co/datasets/TIGER-Lab/MMLU-Pro">MMLU-Pro</a> (MIT licence): 10 options each, across 14 subjects, sampled from the 12,032-question test set in proportion to each subject (seed 20261208).</p>
      <ul class="plain" style="margin-top:8px">
        <li>The official zero-shot chain-of-thought prompt: think step by step, finish with "the answer is (X)". The letter is read from that phrase, then from "Answer: X", then from the last standalone letter; a reply with none counts as wrong.</li>
        <li>Greedy decoding (temperature 0), up to 8,192 tokens per answer, 256 questions at once, on the same vLLM server and settings as the speed runs.</li>
        <li>Thinking off for every model that allows it, so the eval measures the model as it is served for chat; gpt-oss uses its lowest reasoning effort.</li>
        <li>Score: accuracy ÷ best accuracy × 100. The 95% range on the Quality page is about ±2 points; smaller differences are not reliable.</li>
      </ul></section>

    <section class="section card"><h2>What the scores do not tell you</h2><ul class="plain">
      <li>Quality is one benchmark: MMLU-Pro (knowledge and reasoning, multiple choice) on a 2,000-question sample with thinking off. It does not measure coding, instruction following, long answers or tool use. A model whose eval has not finished is scored without it (marked pending).</li>
      <li>Each run uses that model's own serving settings (engine build, precision, cache size). They are listed on each run; untuned settings can hold a model back.</li>
      <li>Scores are relative: when a better run joins, everyone else's scores go down. Compare runs on the same board.</li>
      <li>Reasoning models that cannot switch reasoning off spend part of each answer's budget on it; the run's settings say when.</li>
      <li>Synthetic random-token prompts make speculative decoding less effective than real text, so models that use it may do better on real documents.</li>
    </ul></section>`;
  const drawJ = () => {
    const s = models.find((x) => x.run.meta.model.id === (S.jModel || jm));
    const u = S.jUsers ?? 4;
    const r = s.run.users.find((x) => num(x.users) === u);
    const el = app.querySelector('#journey');
    if (!r) { el.innerHTML = '<p class="muted small">No data for this step.</p>'; return; }
    const ttft = num(r.ttft_s_p50), e2e = num(r.e2e_s_p50), write = Math.max(0, e2e - ttft), tot = ttft + write;
    const color = colorOf(s.run.meta.model.id);
    const within = ttft <= S.slo.ttft && num(r.per_user_tok_s_p50) >= S.slo.tps;
    el.innerHTML = `<div class="track" role="img" aria-label="Wait and read ${secs(ttft)}, then writing ${secs(write)}">
        <div class="seg wait" style="flex-basis:${(100 * ttft) / tot}%">${ttft / tot > 0.12 ? `wait + read ${secs(ttft)}` : ''}</div>
        <div class="seg" style="flex-basis:${(100 * write) / tot}%;background:${color}">${write / tot > 0.16 ? `writing ${secs(write)}` : ''}</div></div>
      <div class="scale"><span>sent</span><span>first token after ${secs(ttft)}</span><span>done after ${secs(e2e)}</span></div>
      <p class="small" style="margin-top:10px">With <b>${u}</b> ${u === 1 ? 'person' : 'people'} sending requests at once on <b>${esc(s.run.meta.model.name)}</b>, the typical answer starts after <b>${secs(ttft)}</b> and is written at <b>${f0(num(r.per_user_tok_s_p50))} tokens/s</b>; ${f0(num(r.peak_running))} requests were being processed at the peak and ${f0(num(r.peak_waiting))} waited. ${within ? `<span class="badge best">within target</span>` : `<span class="badge">outside target</span>`} ${info('slo')}</p>`;
  };
  app.querySelector('#jm').addEventListener('change', (e) => { S.jModel = e.target.value; drawJ(); });
  app.querySelector('#ju').addEventListener('input', (e) => { S.jUsers = steps[+e.target.value]; app.querySelector('#juv').textContent = S.jUsers; drawJ(); });
  app.querySelector('#mm').addEventListener('change', (e) => { S.mMetric = e.target.value; pageMethod(); });
  bindPagers(app, pageMethod);
  drawJ(); redraw = () => {};
}

// ---------- routing ----------
function syncHash() {
  const [path] = location.hash.slice(1).split('?');
  const q = new URLSearchParams();
  if (S.preset !== 'balanced') q.set('p', S.preset);
  if (S.preset === 'custom') { q.set('w', CATEGORIES.map((c) => S.weights[c.id]).join(',')); q.set('t', S.slo.ttft); q.set('s', S.slo.tps); }
  if (S.cat !== 'overall') q.set('c', S.cat);
  const qs = q.toString();
  history.replaceState(null, '', `#${path || '/'}${qs ? '?' + qs : ''}`);
}
function readHash() {
  let h = location.hash.slice(1);
  const legacy = /(?:^|&)model=([\w.-]+)/.exec(h); if (legacy) { history.replaceState(null, '', `#/model/${legacy[1]}`); h = `/model/${legacy[1]}`; }
  const [path, qs] = h.split('?');
  const q = new URLSearchParams(qs || '');
  const p = q.get('p');
  if (p && PRESETS.some((x) => x.id === p)) { const pr = PRESETS.find((x) => x.id === p); S.preset = p; S.weights = { ...pr.weights }; S.slo = { ...pr.slo }; }
  else if (p === 'custom') { const w = (q.get('w') || '').split(',').map(Number); S.preset = 'custom'; CATEGORIES.forEach((c, i) => { if (w[i] >= 0) S.weights[c.id] = w[i]; }); if (+q.get('t') > 0) S.slo.ttft = +q.get('t'); if (+q.get('s') > 0) S.slo.tps = +q.get('s'); }
  const c = q.get('c'); if (c && (c === 'overall' || CATEGORIES.some((x) => x.id === c))) S.cat = c;
  return (path || '/').split('/').filter(Boolean);
}
function route() {
  hidePop();
  const parts = readHash();
  const page = parts[0] || 'board';
  document.querySelectorAll('.nav a').forEach((a) => a.toggleAttribute('aria-current', a.dataset.route === (page === 'model' ? 'board' : page)));
  document.querySelectorAll('.nav a[aria-current]').forEach((a) => a.setAttribute('aria-current', 'page'));
  if (page === 'model') pageModel(parts[1], parts[2]);
  else if (page === 'compare') pageCompare(parts[1], parts[2]);
  else if (page === 'runs') pageRuns();
  else if (page === 'quality') pageQuality(parts[1]);
  else if (page === 'method') pageMethod();
  else pageBoard();
}
let lastPath = '';
addEventListener('hashchange', () => { const p = location.hash.split('?')[0]; route(); if (p !== lastPath) { scrollTo(0, 0); lastPath = p; } });
let lastW = innerWidth;
addEventListener('resize', () => { if (Math.abs(innerWidth - lastW) > 4) { lastW = innerWidth; requestAnimationFrame(() => redraw()); } });

// ---------- load ----------
const getJson = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`${r.status} ${u}`); return r.json(); });
Promise.all([getJson('data/runs.json'), getJson('data/evals.json').catch(() => ({ evals: [] })), getJson('data/swe.json').catch(() => ({ tasks: [], runs: [] }))])
  .then(([json, ev, swe]) => {
    D.swe = { tasks: swe.tasks, runs: swe.runs.slice().sort((a, b) => a.meta.date.localeCompare(b.meta.date)) };
    D.runs = json.runs.slice().sort((a, b) => a.meta.date.localeCompare(b.meta.date));
    D.evals = ev.evals.slice().sort((a, b) => a.meta.date.localeCompare(b.meta.date));
    // each run carries its model's latest quality eval (quality belongs to the model, not the run)
    for (const r of D.runs) { const e = D.evals.filter((x) => x.meta.model_id === r.meta.model.id).at(-1); r.quality = e ? { ...e.meta, subjects: e.subjects } : null; }
    for (const r of D.runs) if (!D.color.has(r.meta.model.id)) { const i = D.color.size; D.color.set(r.meta.model.id, `var(--m${(i % 8) + 1})`); if (i >= 8) D.ring.add(r.meta.model.id); D.models.push(r.meta.model); }
    lastPath = location.hash.split('?')[0];
    route();
  })
  .catch((e) => { console.error(e); app.innerHTML = '<p class="err">Could not load the runs. Try reloading the page.</p>'; });
