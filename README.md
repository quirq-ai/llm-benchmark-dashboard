# LLM serving benchmark dashboard

A static dashboard showing the speed, latency and capacity of **Qwen4-35B-A3B** (BF16) served with
[vLLM](https://github.com/vllm-project/vllm) on one NVIDIA RTX PRO 6000 Blackwell (96 GB).

| | |
|---|---|
| Speed for one user | ~195 tokens/s, first token after ~39 ms |
| Requests processed at once | 39 for short chats, 24 with 32K-token prompts; the rest queue |
| Total output, fully loaded | ~1,517 tokens/s |
| Time to first token by prompt length | 1.3 s at 32K, 24 s at 512K, 54 s at 1M tokens |
| Failed requests | 0 of 3,630 |

The benchmark scripts, serving configs and raw `vllm bench serve` results are in
[quirq-gates/llm-server-rtx-pro-6000](https://github.com/quirq-gates/llm-server-rtx-pro-6000).
This repo holds only the page and the four summary CSVs it draws.

## Run locally

```bash
npm run build     # writes dist/
npm run dev       # builds, then serves dist/ on http://localhost:3000
```

No dependencies: Node 18+ and a browser. d3 7.9.0 is vendored in `vendor/`.

## Layout

```
src/page.html      the dashboard markup, styles and chart code
src/dash-shim.js   loads data/*.csv and runs each chart when the data arrives and on resize
src/shell.html     the HTML document and theme the page is placed into
data/*.csv         summary results (users, context, longdocs, timeline)
build.mjs          builds dist/ with relative paths only, so it works under any URL prefix
```

To show a new run, replace the CSVs in `data/` with the `summary/` output of `analyze.py`
from the benchmark repo and rebuild.

## Deploy

`vercel.json` sets the build to `npm run build` with output `dist/`. Import the repo as a Vercel
project with no framework preset.

## Licence

MIT. d3 is ISC-licensed; see `vendor/LICENSE-d3.txt`.
