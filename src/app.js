// Serving leaderboard: every benchmark run, scored and ranked, with model, compare, runs
// and method pages. Plain ES module + d3 (global). Routes live in the URL hash.
import { CATEGORIES, METRICS, PRESETS, scoreRuns, leaderboard, requestCount } from './scoring.js';

const app = document.getElementById('app');
const pop = document.getElementById('pop');
const D = { runs: [], color: new Map(), models: [] };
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
  return f0(v);
};
const dateFmt = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const colorOf = (id) => D.color.get(id) || 'var(--fg-3)';
const heatLevel = (s) => (s >= 95 ? 5 : s >= 80 ? 4 : s >= 65 ? 3 : s >= 50 ? 2 : s >= 30 ? 1 : 0);
const medal = (r) => (r <= 3 ? `<span class="medal ${['g', 's', 'b'][r - 1]}">${r}</span>` : r);
const scored = () => scoreRuns(D.runs, { weights: S.weights, slo: S.slo });

// ---------- explanations (popovers) ----------
const TERMS = {
  score: { t: 'Score (0–100)', d: 'Each metric is scored against the best run on the board (best = 100). Categories average their metrics; the overall score weights the categories by the use case you pick, times the share of requests that succeeded.', f: 'overall = Σ weight × category ÷ Σ weight × success rate' },
  runs: { t: 'Runs', d: 'How many benchmark runs this model has. The leaderboard shows its best run under the current weights; every run is kept on the Runs page.' },
  ttft: { t: 'Time to first token', d: 'From sending a request until the first token comes back. Includes any time waiting in line and reading the prompt. Voice needs well under a second.' },
  tps: { t: 'Tokens per second, per person', d: 'How fast one answer is written once it starts (1 ÷ median time between tokens). People read about 5–8 tokens/s and speak about 3.' },
  slo: { t: 'Targets for "users within target"', d: 'A step of the users test counts only if the median answer starts within the time target AND the typical person gets at least the speed target. The score is the largest such step.' },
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

function scatter(el, rows, xc, yc) {
  const W = el.clientWidth || 320, H = 300, m = { t: 16, r: 24, b: 40, l: 48 };
  const xs = d3.scaleLinear().domain([0, 105]).range([m.l, W - m.r]);
  const ys = d3.scaleLinear().domain([0, 105]).range([H - m.b, m.t]);
  const svg = d3.select(el).html('').append('svg').attr('role', 'img').attr('aria-label', `Scatter: ${xc.name} score against ${yc.name} score for each model`);
  svg.style('height', `${H}px`);
  const t = [0, 25, 50, 75, 100];
  svg.append('g').attr('class', 'grid').selectAll('line').data(t).join('line').attr('x1', m.l).attr('x2', W - m.r).attr('y1', ys).attr('y2', ys);
  svg.append('g').attr('class', 'axis').attr('transform', `translate(0,${H - m.b})`).call(d3.axisBottom(xs).tickValues(t).tickSizeOuter(0));
  svg.append('g').attr('class', 'axis').attr('transform', `translate(${m.l},0)`).call(d3.axisLeft(ys).tickValues(t).tickSizeOuter(0)).call((g) => g.select('.domain').remove());
  svg.append('text').attr('x', (m.l + W - m.r) / 2).attr('y', H - 6).attr('text-anchor', 'middle').text(`${xc.name} score →`);
  svg.append('text').attr('transform', `translate(12,${(m.t + H - m.b) / 2}) rotate(-90)`).attr('text-anchor', 'middle').text(`${yc.name} score →`);
  const g = svg.append('g').selectAll('g').data(rows).join('g').attr('transform', (r) => `translate(${xs(r.best.catScores[xc.id])},${ys(r.best.catScores[yc.id])})`).style('cursor', 'pointer')
    .on('click', (_, r) => { location.hash = `#/model/${r.best.run.meta.model.id}`; });
  g.append('circle').attr('r', 8).style('fill', (r) => colorOf(r.best.run.meta.model.id)).style('stroke', 'var(--panel)').attr('stroke-width', 2);
  // place each label beside its dot, trying right/left and small vertical shifts so labels never overlap
  // each other or another dot; the first free spot wins (dots near the top are placed first)
  const pts = rows.map((r) => ({ r, x: xs(r.best.catScores[xc.id]), y: ys(r.best.catScores[yc.id]), w: r.best.run.meta.model.name.length * 6.8 + 4 }));
  const boxes = pts.map((p) => ({ x0: p.x - 9, x1: p.x + 9, y0: p.y - 9, y1: p.y + 9 }));
  const hit = (b) => b.x0 < m.l || b.x1 > W - 2 || b.y0 < 0 || b.y1 > H - m.b + 6 || boxes.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
  const place = new Map();
  for (const p of [...pts].sort((a, b) => a.y - b.y)) {
    let best = null;
    for (const dy of [0, -15, 15, -30, 30, -45, 45]) {
      for (const side of p.x > W - 140 ? [-1, 1] : [1, -1]) {
        const x0 = side > 0 ? p.x + 12 : p.x - 12 - p.w;
        const b = { x0, x1: x0 + p.w, y0: p.y + dy - 7, y1: p.y + dy + 7 };
        if (!hit(b)) { best = { side, dy, b }; break; }
      }
      if (best) break;
    }
    best ||= { side: p.x > W - 140 ? -1 : 1, dy: 0, b: null };
    if (best.b) boxes.push(best.b);
    place.set(p.r, best);
  }
  g.append('line').attr('class', 'lead').attr('x1', 0).attr('y1', 0).attr('x2', (r) => place.get(r).side * 10).attr('y2', (r) => place.get(r).dy)
    .style('stroke', 'var(--fg-3)').style('stroke-width', 1).style('display', (r) => (place.get(r).dy ? null : 'none'));
  g.append('text').attr('class', 'lbl').attr('x', (r) => place.get(r).side * 12).attr('y', (r) => place.get(r).dy).attr('text-anchor', (r) => (place.get(r).side > 0 ? 'start' : 'end')).attr('dy', '0.32em').text((r) => r.best.run.meta.model.name);
  g.selectAll('circle').raise();
  g.append('title').text((r) => `${r.best.run.meta.model.name}: ${xc.name} ${f0(r.best.catScores[xc.id])}, ${yc.name} ${f0(r.best.catScores[yc.id])}`);
}

// ---------- shared bits ----------
const modelCell = (meta) => `<div class="model"><span class="dot" style="background:${colorOf(meta.model.id)}"></span><div><div class="nm">${esc(meta.model.name)}</div><div class="org">${esc(meta.model.org)} · ${esc(meta.model.precision)} · ${esc(meta.model.size)}</div></div></div>`;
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
  const body = rows.map((r) => {
    const b = r.best, id = b.run.meta.model.id;
    const cells = S.cat === 'overall'
      ? CATEGORIES.map((c) => { const s = b.catScores[c.id]; return `<td class="r"><span class="heat h${heatLevel(s)}" data-info="${c.id}" data-extra="${esc(b.run.meta.model.name)}: ${f0(s)} (#${ranks[c.id].get(id)} of ${rows.length})">${f0(s)}<small>#${ranks[c.id].get(id)}</small></span></td>`; }).join('')
      : metrics.map((m) => { const v = b.values[m.id], isBest = v === b.best[m.id]; return `<td class="r num">${fmt(m, v)} ${isBest ? '<span class="badge best">best</span>' : `<span class="badge">${f0(b.metricScores[m.id])}</span>`}</td>`; }).join('');
    return `<tr class="click" data-model="${esc(id)}" tabindex="0"><td class="rank">${medal(r.rank)}</td><td>${modelCell(b.run.meta)}</td><td>${scoreCell(r.score, colorOf(id))}</td>${cells}<td class="r num">${r.runs.length}</td><td class="r small muted">${dateFmt(b.run.meta.date)}</td></tr>`;
  }).join('');
  const sx = S.scx || 'resp', sy = S.scy || 'cap';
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
      <p class="small muted" style="margin:10px 0 12px">${S.cat === 'overall' ? `Ranked for <b>${esc(presetName())}</b>. Category cells show each score and its rank; hover for details.` : esc(cat.what)} Click a row for the model's full results.</p>
      <div class="tablewrap"><table>
        <thead><tr><th class="rank">#</th><th>Model</th><th>Score ${info('score')}</th>${head}<th class="r">Runs ${info('runs')}</th><th class="r">Best run</th></tr></thead>
        <tbody>${body}</tbody></table></div>
    </section>
    <section class="section grid2">
      <div class="card">
        <div class="section-head" style="margin:0"><div><h2>Where each model stands</h2><p class="small muted">Category scores of each model's best run. Click a dot to open the model.</p></div>
          <div class="vs"><select class="select" id="scx" aria-label="Horizontal axis">${CATEGORIES.map((c) => `<option value="${c.id}"${c.id === sx ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select><span class="x">×</span>
          <select class="select" id="scy" aria-label="Vertical axis">${CATEGORIES.map((c) => `<option value="${c.id}"${c.id === sy ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></div></div>
        <div class="chart" id="scatter"></div>
      </div>
      <div class="card">
        <h2>What is measured</h2><p class="small muted">Three tests per run, each step with brand-new prompts so nothing comes from cache. Eight metrics feed four categories.</p>
        <div style="margin-top:12px">${CATEGORIES.map((c) => `<div style="padding:9px 0;border-bottom:1px solid var(--line)"><h3>${esc(c.name)} ${info(c.id)}</h3><p class="small muted">${METRICS.filter((m) => m.cat === c.id).map((m) => `${esc(m.name)} ${info(m.id)}`).join(' · ')}</p></div>`).join('')}</div>
        <p class="small" style="margin-top:12px"><a href="#/method">How the tests and scores work →</a></p>
      </div>
    </section>`;
  bindControls(pageBoard);
  app.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => { S.cat = b.dataset.cat; syncHash(); pageBoard(); }));
  app.querySelectorAll('tr[data-model]').forEach((tr) => {
    const go = () => { location.hash = `#/model/${tr.dataset.model}`; };
    tr.addEventListener('click', (e) => { if (!e.target.closest('button')) go(); });
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
  const drawSc = () => scatter(app.querySelector('#scatter'), rows, CATEGORIES.find((c) => c.id === (S.scx || 'resp')), CATEGORIES.find((c) => c.id === (S.scy || 'cap')));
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
  const breakdown = CATEGORIES.map((c) => `<div class="cat"><div class="cathead"><h3>${esc(c.name)} ${info(c.id)}</h3><span><span class="badge">#${ranks[c.id].get(id)} of ${board.length}</span> <span class="n">${f0(cur.catScores[c.id])}</span></span></div>
    ${METRICS.filter((m) => m.cat === c.id).map((m) => { const v = cur.values[m.id], b = cur.best[m.id]; return `<div class="mrow"><span class="nm">${esc(m.name)} ${info(m.id)}</span><span class="mbar" data-info="${m.id}" data-extra="${esc(`${fmt(m, v)} vs best ${fmt(m, b)} → ${f0(cur.metricScores[m.id])}`)}"><i style="width:${Math.min(100, cur.metricScores[m.id])}%;background:${color}"></i></span><span class="val">${fmt(m, v)}</span></div>`; }).join('')}</div>`).join('');
  app.innerHTML = `
    <a class="back" href="#/">← Leaderboard</a>
    <div class="mhead">
      <div><div class="title"><span class="dot" style="background:${color}"></span><h1 style="margin:0">${esc(meta.model.name)}</h1></div>
        <p class="muted" style="margin-top:6px">${esc(meta.model.org)} · ${esc(meta.model.size)} · ${esc(meta.model.precision)} · ${esc(meta.model.license)} · up to ${tokFmt(meta.model.max_context)} tokens</p>
        <div class="chips">${CATEGORIES.map((c) => { const r = ranks[c.id].get(id); return `<span class="chip">${r === 1 ? '🏆 ' : ''}#${r} ${esc(c.name)}</span>`; }).join('')}</div></div>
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
  const winner = (m) => { const va = A.values[m.id], vb = B.values[m.id]; if (!(va > 0) && !(vb > 0)) return 0; if (va === vb) return 0; const aWins = m.better === 'low' ? va < vb : va > vb; return aWins ? 1 : 2; };
  const ratio = (m) => { const va = A.values[m.id], vb = B.values[m.id]; if (!(va > 0) || !(vb > 0) || va === vb) return ''; const r = m.better === 'low' ? Math.max(va, vb) / Math.min(va, vb) : Math.max(va, vb) / Math.min(va, vb); return `${d3.format('.2~f')(r)}×`; };
  const catWins = CATEGORIES.map((c) => ({ c, d: A.catScores[c.id] - B.catScores[c.id] }));
  const winsA = catWins.filter((x) => x.d > 0.5).map((x) => x.c.name), winsB = catWins.filter((x) => x.d < -0.5).map((x) => x.c.name);
  const list = (xs) => (xs.length > 1 ? xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1] : xs[0]);
  const verdict = `${A.overall >= B.overall ? `<b>${esc(nA)}</b> ranks higher for ${esc(presetName())} (${f0(A.overall)} vs ${f0(B.overall)}).` : `<b>${esc(nB)}</b> ranks higher for ${esc(presetName())} (${f0(B.overall)} vs ${f0(A.overall)}).`} ${winsA.length ? `${esc(nA)} leads on ${esc(list(winsA))}` : ''}${winsA.length && winsB.length ? '; ' : ''}${winsB.length ? `${esc(nB)} leads on ${esc(list(winsB))}` : ''}.`;
  const rowsHtml = CATEGORIES.map((c) => `<tr><th colspan="4" style="position:static">${esc(c.name)} ${info(c.id)} <span class="num" style="float:right">${f0(A.catScores[c.id])} · ${f0(B.catScores[c.id])}</span></th></tr>` + METRICS.filter((m) => m.cat === c.id).map((m) => { const w = winner(m); return `<tr><td>${esc(m.name)} ${info(m.id)}</td><td class="r num${w === 1 ? ' win' : ''}">${fmt(m, A.values[m.id])}</td><td class="r num${w === 2 ? ' win' : ''}">${fmt(m, B.values[m.id])}</td><td class="r small muted">${ratio(m)}</td></tr>`; }).join('')).join('');
  const two = (key, rowsKey) => [{ rows: A.run[rowsKey], key, label: nA, color: cA }, { rows: B.run[rowsKey], key, label: nB, color: cB }];
  const ticksU = stepsOf(A.run.users, B.run.users), ticksL = stepsOf(A.run.longdocs, B.run.longdocs);
  const charts = [
    ['Speed each person sees', 'tokens/s, by users at once', (el) => lineChart(el, { x: 'users', xlog: true, xticks: ticksU, aria: 'Compare speed per person', tipTitle: (x) => `${x} users`, tipFmt: (v) => `${f0(v)} tok/s`, series: two('per_user_tok_s_p50', 'users') })],
    ['Total output of the server', 'tokens/s, all users together', (el) => lineChart(el, { x: 'users', xlog: true, xticks: ticksU, left: 54, aria: 'Compare total output', tipTitle: (x) => `${x} users`, tipFmt: (v) => `${f0(v)} tok/s`, series: two('total_output_tok_s', 'users') })],
    ['Time until the answer starts', 'seconds, median, log scale', (el) => lineChart(el, { x: 'users', xlog: true, xticks: ticksU, ylog: true, yfmt: secAxis, aria: 'Compare time to first token by users', tipTitle: (x) => `${x} users`, tipFmt: secs, series: two('ttft_s_p50', 'users') })],
    ['Time until the answer starts, by prompt length', 'seconds, one user, log scales', (el) => lineChart(el, { x: 'prompt_tokens', xlog: true, ylog: true, xticks: [1024, 8192, 32768, 131072, 1000000], xfmt: tokFmt, yfmt: secAxis, aria: 'Compare time to first token by prompt length', tipTitle: (x) => `${tokFmt(x)}-token prompt`, tipFmt: secs, series: two('ttft_s_p50', 'context').map((s) => ({ ...s, end: (p) => secs(p.y) })) })],
    ['32K-token documents: requests at once', 'peak requests being processed', (el) => lineChart(el, { x: 'users', xlog: true, xticks: ticksL, aria: 'Compare concurrent long documents', tipTitle: (x) => `${x} users, 32K prompts`, tipFmt: f0, series: two('peak_running', 'longdocs') })],
    ['32K-token documents: time until the answer starts', 'seconds, median, log scale', (el) => lineChart(el, { x: 'users', xlog: true, xticks: ticksL, ylog: true, yfmt: secAxis, aria: 'Compare time to first token with 32K prompts', tipTitle: (x) => `${x} users, 32K prompts`, tipFmt: secs, series: two('ttft_s_p50', 'longdocs') })],
  ];
  const cmpKey = `<div class="key"><span><i style="border-color:${cA}"></i>${esc(nA)}</span><span><i style="border-color:${cB}"></i>${esc(nB)}</span></div>`;
  app.innerHTML = `
    <h1>Compare</h1>
    <div class="vs" style="margin-top:10px"><span class="dot" style="background:${cA}"></span><select class="select" id="ca" aria-label="First model">${opt(a)}</select><span class="x">vs</span><span class="dot" style="background:${cB}"></span><select class="select" id="cb" aria-label="Second model">${opt(b)}</select></div>
    <p class="verdict">${verdict}</p>
    ${controlsHtml()}
    <div class="section">
      <div class="tablewrap"><table><thead><tr><th>Metric</th><th class="r"><span class="dot" style="background:${cA}"></span> ${esc(nA)}</th><th class="r"><span class="dot" style="background:${cB}"></span> ${esc(nB)}</th><th class="r">Gap</th></tr></thead><tbody>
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
      <tbody>${sorted.map((s) => { const m = s.run.meta, id = m.model.id; return `<tr>
        <td class="num small"><a href="#/model/${esc(id)}/${esc(m.run_id)}">${esc(m.run_id.split('__')[1] || m.run_id)}</a></td>
        <td>${modelCell(m)}</td>
        <td class="small">${dateFmt(m.date)}</td>
        <td class="small muted" style="white-space:normal;min-width:260px">${esc(m.engine)}<br>${esc(m.settings.slice(0, 2).join('; '))}</td>
        <td class="r num">${f0(requestCount(s.run))}</td>
        <td class="r num">${f1(s.success * 100)}%</td>
        <td>${scoreCell(s.overall, colorOf(id))}</td>
        <td class="small"><a href="${esc(m.source)}">raw ↗</a> · ${['users', 'context', 'longdocs'].map((t) => `<a href="runs/${esc(m.run_id)}/${t}.csv" download>${t}.csv</a>`).join(' · ')}</td></tr>`; }).join('')}</tbody></table></div>
    <div class="card section"><h2>Add a run</h2><p class="small muted">Run <code>benchmarks/perf/run_perf.sh</code> and <code>analyze.py</code> in the benchmark repo, then copy the run's <code>summary/*.csv</code> to <code>runs/&lt;model&gt;__&lt;timestamp&gt;/</code> in this repo with a <code>meta.json</code> like the existing ones, and rebuild. It joins the board and every score updates.</p></div>`;
  bindControls(pageRuns);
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
        <div class="card"><h3>2 · Categories, then the overall score</h3><p class="small muted">A category is the mean of its two metrics. The overall score weights the four categories by the use case, then multiplies by the share of requests that succeeded.</p>
          <div class="formula" style="margin-top:8px">overall = (Σ weight × category ÷ Σ weight) × success rate</div>
          <p class="small muted" style="margin-top:8px">Now: <b>${esc(presetName())}</b> — ${CATEGORIES.map((c) => `${esc(c.short)} ${S.weights[c.id]}`).join(' · ')}; target: start within ${secs(S.slo.ttft)} at ≥ ${S.slo.tps} tok/s each. ${p ? esc(p.why) : ''}</p></div>
      </div>
      <div class="card section"><div class="section-head" style="margin:0"><div><h3>Worked example</h3><p class="small muted">Pick a metric to see every run's value and score.</p></div>
        <select class="select" id="mm" aria-label="Metric">${METRICS.map((x) => `<option value="${x.id}"${x.id === mid ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
        <p class="small" style="margin-top:8px">${esc(m.what)}</p>
        <div class="tablewrap" style="margin-top:10px"><table><thead><tr><th>Run</th><th class="r">Value</th><th class="r">Best on board</th><th>Formula</th><th class="r">Score</th></tr></thead><tbody>
          ${sc.map((s) => { const v = s.values[m.id], b = s.best[m.id]; const f = m.better === 'low' ? `${fmt(m, b)} ÷ ${fmt(m, v)}` : m.scale === 'log' ? `log₂(1+${f0(v)}) ÷ log₂(1+${f0(b)})` : `${fmt(m, v)} ÷ ${fmt(m, b)}`; return `<tr><td>${modelCell(s.run.meta)}</td><td class="r num">${fmt(m, v)}</td><td class="r num">${fmt(m, b)}</td><td class="num small muted">${f} × 100</td><td class="r num"><b>${f0(s.metricScores[m.id])}</b></td></tr>`; }).join('')}
        </tbody></table></div>
        ${m.id === 'slo_users' ? `<p class="small muted" style="margin-top:8px">With the current targets (start within ${secs(S.slo.ttft)}, at least ${S.slo.tps} tok/s each). Change them under "Adjust" on the leaderboard and this table changes.</p>` : ''}</div>
    </section>

    <section class="section card"><h2>What the scores do not tell you</h2><ul class="plain">
      <li>Speed only. Answer quality is not measured here.</li>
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
  else if (page === 'method') pageMethod();
  else pageBoard();
}
let lastPath = '';
addEventListener('hashchange', () => { const p = location.hash.split('?')[0]; route(); if (p !== lastPath) { scrollTo(0, 0); lastPath = p; } });
let lastW = innerWidth;
addEventListener('resize', () => { if (Math.abs(innerWidth - lastW) > 4) { lastW = innerWidth; requestAnimationFrame(() => redraw()); } });

// ---------- load ----------
fetch('data/runs.json')
  .then((r) => { if (!r.ok) throw new Error(`${r.status} data/runs.json`); return r.json(); })
  .then((json) => {
    D.runs = json.runs.slice().sort((a, b) => a.meta.date.localeCompare(b.meta.date));
    for (const r of D.runs) if (!D.color.has(r.meta.model.id)) { const i = D.color.size; D.color.set(r.meta.model.id, i < 8 ? `var(--m${i + 1})` : 'var(--fg-3)'); D.models.push(r.meta.model); }
    lastPath = location.hash.split('?')[0];
    route();
  })
  .catch((e) => { console.error(e); app.innerHTML = '<p class="err">Could not load the runs. Try reloading the page.</p>'; });
