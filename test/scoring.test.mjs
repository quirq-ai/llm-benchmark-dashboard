import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadRuns, loadEvals } from '../build.mjs';
import { scoreRuns, leaderboard, usersWithinTarget, commonLimits, PRESETS, METRICS, CATEGORIES } from '../src/scoring.js';

const runs = loadRuns();
// attach each model's latest quality eval, the way the page does
const evals = loadEvals(undefined, runs);
for (const r of runs) { const e = evals.filter((x) => x.meta.model_id === r.meta.model.id).at(-1); r.quality = e ? e.meta : null; }
const balanced = PRESETS.find((p) => p.id === 'balanced');

test('every run has the tables and the metrics it needs', () => {
  for (const r of runs) {
    for (const t of ['users', 'context', 'longdocs', 'timeline']) assert.ok(r[t].length > 0, `${r.meta.run_id} ${t}`);
    for (const m of METRICS.filter((x) => x.cat !== 'qual')) assert.ok(m.value(r, balanced.slo) > 0, `${r.meta.run_id} ${m.id}`);
  }
});

test('the best run on each metric scores 100 and nobody scores above it', () => {
  const sc = scoreRuns(runs, balanced);
  for (const m of METRICS) {
    const scores = sc.map((s) => s.metricScores[m.id]);
    if (m.cat === 'qual' && !sc.some((s) => s.run.quality)) continue;
    assert.equal(Math.max(...scores).toFixed(6), (100).toFixed(6), m.id);
    for (const s of scores) assert.ok(s >= 0 && s <= 100 + 1e-9, `${m.id} ${s}`);
  }
});

test('overall is the weighted category mean times the success rate', () => {
  const w = { resp: 1, cap: 3, docs: 0, ctx: 0, qual: 0 };
  for (const s of scoreRuns(runs, { weights: w, slo: balanced.slo })) {
    const expect = ((s.catScores.resp + 3 * s.catScores.cap) / 4) * s.success;
    assert.ok(Math.abs(s.overall - expect) < 1e-9);
  }
});

test('users within target follows the targets', () => {
  const rows = [{ users: 1, ttft_s_p50: 0.1, per_user_tok_s_p50: 100 }, { users: 8, ttft_s_p50: 0.4, per_user_tok_s_p50: 30 }, { users: 64, ttft_s_p50: 3, per_user_tok_s_p50: 30 }];
  assert.equal(usersWithinTarget(rows, { ttft: 1, tps: 20 }), 8);
  assert.equal(usersWithinTarget(rows, { ttft: 5, tps: 20 }), 64);
  assert.equal(usersWithinTarget(rows, { ttft: 1, tps: 200 }), 0);
});

test('the leaderboard keeps one row per model and ranks by score', () => {
  const rows = leaderboard(scoreRuns(runs, balanced));
  assert.equal(new Set(rows.map((r) => r.best.run.meta.model.id)).size, rows.length);
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].score >= rows[i].score);
  assert.equal(rows[0].rank, 1);
  for (const c of CATEGORIES) assert.equal(leaderboard(scoreRuns(runs, balanced), c.id).length, rows.length);
});

test('users and long-documents tests are scored only up to the steps every run has', () => {
  const extra = runs.map((r, i) => (i === 0 ? { ...r, users: [...r.users, { ...r.users.at(-1), users: 4096, total_output_tok_s: 1e9, failed: 999 }] } : r));
  const before = scoreRuns(runs, balanced), after = scoreRuns(extra, balanced);
  assert.deepEqual(after[0].limits, before[0].limits);
  for (let i = 0; i < runs.length; i++) assert.ok(Math.abs(after[i].overall - before[i].overall) < 1e-9);
});

test('a model without a quality eval is scored on the categories it has', () => {
  const fake = runs.map((r, i) => ({ ...r, quality: i === 0 ? { accuracy: 0.8 } : i === 1 ? { accuracy: 0.4 } : null }));
  const w = { resp: 1, cap: 1, docs: 0, ctx: 0, qual: 2 };
  const sc = scoreRuns(fake, { weights: w, slo: balanced.slo });
  assert.equal(sc[0].catScores.qual, 100);
  assert.equal(sc[1].catScores.qual, 50);
  assert.ok(isNaN(sc[2].catScores.qual));
  // until every run has quality, it does not count toward anyone's overall score
  for (const x of sc) assert.ok(Math.abs(x.overall - ((x.catScores.resp + x.catScores.cap) / 2) * x.success) < 1e-9);
  // once every run has it, it does
  const all = scoreRuns(fake.map((r, i) => ({ ...r, quality: { accuracy: i === 0 ? 0.8 : 0.4 } })), { weights: w, slo: balanced.slo });
  const s0 = all[0]; assert.ok(Math.abs(s0.overall - ((s0.catScores.resp + s0.catScores.cap + 200) / 4) * s0.success) < 1e-9);
  const byQ = leaderboard(sc, 'qual');
  assert.equal(byQ[0].best.run.meta.model.id, fake[0].meta.model.id);
  assert.ok(isNaN(byQ.at(-1).score));
});
