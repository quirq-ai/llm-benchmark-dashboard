# bench

bench by [quirq](https://quirq.ai): an LLM serving and quality leaderboard.

An interactive leaderboard of open-weight models served with
[vLLM](https://github.com/vllm-project/vllm) on one NVIDIA RTX PRO 6000 Blackwell (96 GB).
Every benchmark run is stored in this repo and scored against the best result on the board.
Live: https://llm-benchmark-dashboard-roan.vercel.app/

| Page | What it shows |
|---|---|
| Leaderboard `#/` | Models ranked by overall score or by one category, with a use-case preset (balanced, voice & live chat, support with documents, long-context analysis, batch throughput), adjustable weights and targets, and a scatter of any two categories |
| Quality `#/quality` | MMLU-Pro accuracy per model with its 95% range, a speed-vs-quality scatter with the models no one beats on both, a subject-by-subject heatmap, and `#/quality/answers`: every question with each model's pick, filterable by subject, model and agreement |
| Coding `#/quality/coding` | SWE-bench Verified Mini: how many of 50 real GitHub issues each model fixes alone in a terminal (task containers without network, official grader), by difficulty, and a task-by-model grid linking every conversation |
| Model `#/model/<id>` | Score breakdown per metric, run details and settings, and eight charts from the run |
| Compare `#/compare/<a>/<b>` | Two models side by side: every metric with the winner and the gap, and six overlaid charts |
| Runs `#/runs` | Every stored run, sortable, with links to its CSVs and raw results |
| How it works `#/method` | The three tests, an interactive "follow one request" view, the scoring formulas, and a worked example per metric |

Every term with an ⓘ explains itself on hover or tap. The URL holds the page, preset, category,
weights and targets, so any view can be shared.

## Current board

Eight models, ten runs, 94,635 requests, and 16,000 graded MMLU-Pro answers (8 Dec 2026).

| Model | Balanced score | MMLU-Pro |
|---|---|---|
| gpt-oss-20b (MXFP4) | 88 | 69.5% |
| Qwen3.5-4B (BF16) | 83 | 76.1% |
| PhoneLLM Mini Alpha 2 (FP8) | 82 | 60.8% |
| Qwen3.6-35B-A3B (FP8) | 80 | 85.9% |
| Qwen3.5-9B (BF16) | 71 | 81.3% |
| Qwen4-35B-A3B (BF16) | 70 | 81.6% |
| Gemma-4-26B-A4B (BF16) | 68 | 83.6% |
| gpt-oss-120b (MXFP4) | 65 | 77.2% |

gpt-oss-20b ranks first for every preset. Scripts, serving configs, raw `vllm bench serve` output
and every MMLU-Pro reply are in [quirq-gates/llm-server-rtx-pro-6000](https://github.com/quirq-gates/llm-server-rtx-pro-6000).

## How scores work

Scoring lives in `src/scoring.js`, which has no DOM code and is tested by `npm test`.

1. Eight metrics are read from each run's summary CSVs, plus MMLU-Pro accuracy from the model's
   quality eval. They fall into five categories: responsiveness, capacity, long documents, long
   context and quality.
2. Each metric gets a score from 0 to 100 relative to the best run on the board:
   - higher is better: `value / best`
   - lower is better: `best / value`
   - count-like metrics (users, prompt length): `log2(1+value) / log2(1+best)`
3. A category score is the mean of its metrics.
4. The overall score is the weighted mean of the category scores × the share of requests that
   succeeded.

Quality is pending for a model until its eval finishes, and joins the overall score only once
every model on the board has a result, so no model is lifted or sunk by being evaluated first.
Each model is ranked by its best run. Scores are relative, so adding a better run lowers
everyone else's.

## Run store

```
runs/<model-id>__<YYYYMMDD-HHMMSS>/
  meta.json       model, hardware, engine, settings, source link, notes for the charts
  users.csv       analyze.py output (summary/)
  context.csv
  longdocs.csv
  timeline.csv
```

```
evals/<model-id>__mmlu-pro__<YYYYMMDD-HHMMSS>/
  meta.json       accuracy, 95% range, tokens, settings, link to every reply in the benchmark repo
  subjects.csv    accuracy per subject
  answers.csv     question_id, pred, correct (1/0), tokens, finish
evals/questions/mmlu-pro-sample2000.jsonl   the 2,000 questions (MMLU-Pro, MIT licence)
```

```
swe/tasks.csv                                   the 50 SWE-bench Verified Mini tasks (id, repo, difficulty, issue title)
swe/<model-id>__swe-mini__<YYYYMMDD-HHMMSS>/
  meta.json       resolved count, by difficulty and repo, steps, tokens, time, settings, links
  results.csv     one row per task (summarize.py output of the benchmark repo's benchmarks/swe/)
```

`scripts/publish_swe.py <run-dir>` adds a run: it refuses labelled runs (`-smoke`, `-invalid-...`) and runs
whose task containers had network, and pins links to the benchmark-repo commit that holds the run.
Coding results are shown on their own and do not count toward the overall score yet.

An eval belongs to a model (`model_id` must match a run's `model.id`); the latest one counts.

### Add a run

1. Run `benchmarks/perf/run_perf.sh` and then `analyze.py` from the benchmark repo.
2. Create `runs/<model-id>__<timestamp>/` and copy the four `summary/*.csv` files into it.
3. Copy a `meta.json` from another run and edit it. `run_id` must equal the folder name, and
   `model.id` groups runs of the same model.
4. Run `npm run build`. The build validates every `meta.json` and fails on a missing field.

The board, the ranks and the charts update by themselves; no page code changes.

## Run locally

```bash
npm test          # scoring tests
npm run build     # validates runs/, writes dist/ (dist/data/runs.json + the page)
npm run dev       # builds, then serves dist/ on http://localhost:3000
```

There are no dependencies: you need Node 18+ and a browser. d3 7.9.0 is vendored in `vendor/`.
All paths are relative, so `dist/` works under any URL prefix.

```
src/index.html   page shell
src/app.js       routing, pages, charts, explanations
src/app.css      light and dark themes
src/scoring.js   metrics, presets and scoring (pure functions)
build.mjs        loads and validates runs/ and evals/, writes dist/, serves it in dev
test/            node --test
```

## Deploy

`vercel.json` sets the build to `npm run build` with output `dist/`. Every push to `main`
redeploys.

## Licence

MIT. d3 is ISC-licensed; see `vendor/LICENSE-d3.txt`.
