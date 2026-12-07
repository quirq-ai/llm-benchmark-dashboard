# LLM serving benchmark dashboard

A static dashboard comparing the speed, latency and capacity of **Qwen4-35B-A3B** (BF16) and
**gpt-oss-120b** (MXFP4), each served with [vLLM](https://github.com/vllm-project/vllm) on one
NVIDIA RTX PRO 6000 Blackwell (96 GB). Live: https://llm-benchmark-dashboard-roan.vercel.app/

| | Qwen4-35B-A3B | gpt-oss-120b |
|---|---|---|
| Speed for one user | ~195 tokens/s | ~184 tokens/s |
| First token, one user | ~39 ms | ~42 ms |
| Requests processed at once, short chats | 39 (the rest queue) | no cap reached (511 at 512 users) |
| Total output, highest measured | ~1,517 tokens/s | ~4,483 tokens/s (512 users) |
| Requests at once, 32K-token prompts | 24 | 11 |
| Longest prompt / first token | 1M tokens / 54 s | 131K tokens / 12.7 s |
| Failed requests | 0 of 3,630 | 0 of 3,624 |

The benchmark scripts, serving configs and raw `vllm bench serve` results are in
[quirq-gates/llm-server-rtx-pro-6000](https://github.com/quirq-gates/llm-server-rtx-pro-6000).
This repo holds only the page and the summary CSVs it draws, one folder per model.

## Run locally

```bash
npm run build     # writes dist/
npm run dev       # builds, then serves dist/ on http://localhost:3000
```

No dependencies: Node 18+ and a browser. d3 7.9.0 is vendored in `vendor/`.

## Layout

```
src/page.html      the dashboard markup, styles and chart code
src/dash-shim.js   loads every model's CSVs, keeps the selected model in the URL (#model=...),
                   and runs each chart when data arrives, on resize and on model change
src/shell.html     the HTML document and theme the page is placed into
data/<model>/*.csv summary results per model (users, context, longdocs, timeline)
build.mjs          builds dist/ with relative paths only, so it works under any URL prefix
```

To add a model, copy the `summary/` output of `analyze.py` from the benchmark repo to
`data/<model-id>/`, add an entry to `MODELS` at the top of the script in `src/page.html`
(id, name, and the notes written from that model's results), and rebuild.

## Deploy

`vercel.json` sets the build to `npm run build` with output `dist/`. Import the repo as a Vercel
project with no framework preset.

## Licence

MIT. d3 is ISC-licensed; see `vendor/LICENSE-d3.txt`.
