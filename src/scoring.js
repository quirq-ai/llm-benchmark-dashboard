// Scoring for bench, the quirq serving leaderboard. Pure functions, no DOM: the page imports this
// module, and `node --test` checks it.
//
// How a run is scored
// 1. Eight measured metrics, each read straight from the run's summary CSVs.
// 2. Each metric becomes 0-100 relative to the best run on the board:
//      higher is better:  value / best
//      lower is better:   best / value
//      count-like (users, prompt length):  log2(1 + value) / log2(1 + best),
//        so doubling counts the same anywhere on the scale.
// 3. A category score is the mean of its metrics' scores.
// 4. The overall score is the weighted mean of the category scores, multiplied by the
//    share of requests that succeeded (a run that drops requests cannot top the board).
// Scores are relative: adding a better run lowers everyone else's.
// Quality (MMLU-Pro) is optional: a model whose eval has not run yet has no quality score (shown as
// "pending"). Quality joins the overall score only once every run on the board has it, so a model
// is never lifted or sunk by being evaluated before the others.
// Runs are compared on equal footing: the users and long-documents tests are scored only up to the
// most users that every run on the board was tested at (charts still show every step).

export const CATEGORIES = [
  { id: 'resp', name: 'Responsiveness', short: 'One user',
    what: 'How fast one person is served: how soon the answer starts and how fast it is written.' },
  { id: 'cap', name: 'Capacity', short: 'Many users',
    what: 'How many people can chat at once while each still gets a good experience, and the most total output the server reached.' },
  { id: 'docs', name: 'Long documents', short: '32K prompts',
    what: 'How many people can each send a 32,768-token document at once, and the total output while they do.' },
  { id: 'ctx', name: 'Long context', short: 'Prompt length',
    what: 'The longest prompt the model accepts, and how fast the server reads prompts.' },
  { id: 'qual', name: 'Quality', short: 'MMLU-Pro',
    what: 'How often the model answers hard multiple-choice questions correctly (MMLU-Pro, 2,000-question sample, thinking off).',
    optional: true },
];

const num = (v) => (v === '' || v == null ? NaN : +v);
const rowAt = (rows, key, x) => rows.find((r) => num(r[key]) === x);
const maxOf = (rows, f) => rows.reduce((m, r) => Math.max(m, num(r[f]) || 0), 0);
const median = (xs) => { const s = xs.filter((x) => !isNaN(x)).sort((a, b) => a - b); if (!s.length) return NaN; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Users served within the target: the largest step of the users test where the median
// start is within `ttft` seconds AND the typical person gets at least `tps` tokens/s.
export function usersWithinTarget(users, slo) {
  let best = 0;
  for (const r of users) {
    const ok = num(r.ttft_s_p50) <= slo.ttft && num(r.per_user_tok_s_p50) >= slo.tps;
    if (ok) best = Math.max(best, num(r.users));
  }
  return best;
}

export const METRICS = [
  { id: 'solo_tps', cat: 'resp', name: 'Speed for one user', unit: 'tok/s', better: 'high', test: 'users',
    what: 'Tokens per second one person sees when they are the only user (median of 24 real chats).',
    value: (run) => num(rowAt(run.users, 'users', 1)?.per_user_tok_s_p50) },
  { id: 'solo_ttft', cat: 'resp', name: 'First token, one user', unit: 's', better: 'low', test: 'users',
    what: 'Time from sending a request to the first token when the server is otherwise idle (median).',
    value: (run) => num(rowAt(run.users, 'users', 1)?.ttft_s_p50) },
  { id: 'slo_users', cat: 'cap', name: 'Users within target', unit: 'users', better: 'high', scale: 'log', test: 'users',
    what: 'The most simultaneous users at which the median answer still starts within the target time and each person still gets the target speed. Set the targets under "Adjust".',
    value: (run, slo) => usersWithinTarget(run.users, slo) },
  { id: 'peak_tps', cat: 'cap', name: 'Peak total output', unit: 'tok/s', better: 'high', test: 'users',
    what: 'The most tokens per second the server produced across all users together, at any step of the users test.',
    value: (run) => maxOf(run.users, 'total_output_tok_s') },
  { id: 'ld_conc', cat: 'docs', name: '32K documents at once', unit: 'requests', better: 'high', scale: 'log', test: 'longdocs',
    what: 'The most 32,768-token requests the server worked on at the same moment (sampled every second).',
    value: (run) => maxOf(run.longdocs, 'peak_running') },
  { id: 'ld_tps', cat: 'docs', name: 'Output with 32K documents', unit: 'tok/s', better: 'high', test: 'longdocs',
    what: 'The most total tokens per second while users each sent a 32,768-token document.',
    value: (run) => maxOf(run.longdocs, 'total_output_tok_s') },
  { id: 'max_ctx', cat: 'ctx', name: 'Longest prompt', unit: 'tokens', better: 'high', scale: 'log', test: 'context',
    what: 'The longest prompt the run served (limited by the model\'s context window).',
    value: (run) => maxOf(run.context, 'prompt_tokens') },
  { id: 'prefill', cat: 'ctx', name: 'Prompt reading speed', unit: 'tok/s', better: 'high', test: 'context',
    what: 'How many prompt tokens per second the server reads before it starts answering (median across prompt lengths).',
    value: (run) => median(run.context.map((r) => num(r.prefill_tok_s))) },
  { id: 'mmlu_pro', cat: 'qual', name: 'MMLU-Pro accuracy', unit: '%', better: 'high', test: 'quality',
    what: 'Share of 2,000 MMLU-Pro questions (10 options each, 14 subjects) answered correctly, thinking off. Random guessing scores 10%.',
    value: (run) => (run.quality ? 100 * run.quality.accuracy : NaN) },
];

export const PRESETS = [
  { id: 'balanced', name: 'Balanced', weights: { resp: 20, cap: 20, docs: 20, ctx: 20, qual: 20 }, slo: { ttft: 1, tps: 20 },
    why: 'Every category counts the same.' },
  { id: 'voice', name: 'Voice & live chat', weights: { resp: 40, cap: 45, docs: 10, ctx: 5, qual: 15 }, slo: { ttft: 0.5, tps: 15 },
    why: 'Answers must start within half a second for many callers at once; 15 tokens/s is several times speaking pace.' },
  { id: 'support', name: 'Support with documents', weights: { resp: 25, cap: 25, docs: 35, ctx: 15, qual: 25 }, slo: { ttft: 2, tps: 20 },
    why: 'Many users, each sending retrieved documents with their question.' },
  { id: 'analysis', name: 'Long-context analysis', weights: { resp: 10, cap: 10, docs: 30, ctx: 50, qual: 20 }, slo: { ttft: 1, tps: 20 },
    why: 'Few users with very long inputs: contracts, codebases, transcripts.' },
  { id: 'batch', name: 'Batch throughput', weights: { resp: 5, cap: 70, docs: 20, ctx: 5, qual: 5 }, slo: { ttft: 5, tps: 10 },
    why: 'Offline jobs: total tokens per second matters, waiting a few seconds does not.' },
];

export function successRate(run) {
  let ok = 0, all = 0;
  for (const t of ['users', 'context', 'longdocs']) for (const r of run[t]) { ok += num(r.completed) || 0; all += (num(r.completed) || 0) + (num(r.failed) || 0); }
  return all ? ok / all : 0;
}

export function requestCount(run) {
  let all = 0;
  for (const t of ['users', 'context', 'longdocs']) for (const r of run[t]) all += (num(r.completed) || 0) + (num(r.failed) || 0);
  return all;
}

function metricScore(m, v, best) {
  if (!(v > 0) || !(best > 0)) return 0;
  if (m.better === 'low') return (100 * best) / v;
  if (m.scale === 'log') return (100 * Math.log2(1 + v)) / Math.log2(1 + best);
  return (100 * v) / best;
}

// True when every run has a quality result, so quality can count toward the overall score.
export const qualityReady = (runs) => runs.length > 0 && runs.every((r) => r.quality);

// The most users every run was tested at, per test: { users, longdocs }.
export function commonLimits(runs) {
  const lim = (t) => Math.min(...runs.map((r) => r[t].reduce((m, x) => Math.max(m, num(x.users) || 0), 0)));
  return runs.length ? { users: lim('users'), longdocs: lim('longdocs') } : { users: Infinity, longdocs: Infinity };
}

// Score every run. Returns one entry per run:
// { run, values: {metricId: value}, metricScores, best: {metricId: best value}, catScores, overall, success, limits }
export function scoreRuns(runs, { weights, slo }) {
  const limits = commonLimits(runs);
  const ready = qualityReady(runs);
  const clip = (run) => ({ ...run, users: run.users.filter((r) => num(r.users) <= limits.users), longdocs: run.longdocs.filter((r) => num(r.users) <= limits.longdocs) });
  const values = runs.map((run) => { const c = clip(run); return Object.fromEntries(METRICS.map((m) => [m.id, m.value(c, slo)])); });
  const best = Object.fromEntries(METRICS.map((m) => {
    const vs = values.map((v) => v[m.id]).filter((x) => x > 0);
    return [m.id, vs.length ? (m.better === 'low' ? Math.min(...vs) : Math.max(...vs)) : NaN];
  }));
  return runs.map((run, i) => {
    const metricScores = Object.fromEntries(METRICS.map((m) => [m.id, metricScore(m, values[i][m.id], best[m.id])]));
    const catScores = Object.fromEntries(CATEGORIES.map((c) => {
      const ms = METRICS.filter((m) => m.cat === c.id);
      if (c.optional && ms.some((m) => !(values[i][m.id] >= 0))) return [c.id, NaN];
      return [c.id, ms.reduce((s, m) => s + metricScores[m.id], 0) / ms.length];
    }));
    const success = successRate(clip(run));
    const used = CATEGORIES.filter((c) => (weights[c.id] || 0) > 0 && !isNaN(catScores[c.id]) && (!c.optional || ready));
    const wSum = used.reduce((s, c) => s + weights[c.id], 0) || 1;
    const overall = (used.reduce((s, c) => s + weights[c.id] * catScores[c.id], 0) / wSum) * success;
    return { run, values: values[i], metricScores, best, catScores, overall, success, limits, qualityReady: ready };
  });
}

// One row per model: its best run under the current weights, plus how many runs it has.
// Ranked by the chosen category (or overall); equal scores share a rank.
export function leaderboard(scored, by = 'overall') {
  const raw = (s) => (by === 'overall' ? s.overall : s.catScores[by]);
  const key = (s) => (isNaN(raw(s)) ? -1 : raw(s)); // missing (pending) scores sort last
  const byModel = new Map();
  for (const s of scored) {
    const id = s.run.meta.model.id;
    const cur = byModel.get(id);
    if (!cur) byModel.set(id, { best: s, runs: [s] });
    else { cur.runs.push(s); if (key(s) > key(cur.best)) cur.best = s; }
  }
  const rows = [...byModel.values()].sort((a, b) => key(b.best) - key(a.best));
  let rank = 0, prev = null;
  rows.forEach((r, i) => { const k = Math.round(key(r.best) * 10) / 10; if (k !== prev) { rank = i + 1; prev = k; } r.rank = rank; r.score = raw(r.best); });
  return rows;
}
