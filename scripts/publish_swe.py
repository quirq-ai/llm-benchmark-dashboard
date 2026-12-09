#!/usr/bin/env python3
"""Add one finished SWE-bench Verified Mini run to bench (local helper of the dashboard session).

  publish_swe.py <run-dir> [--no-push] [--allow-unpublished]

Only clean runs: the folder name has no suffix (-smoke, -invalid-...) and meta.json says
"container_network": "none". The run must already be in the benchmark repo (published there by
the SWE session) so links can be pinned to that commit; --allow-unpublished links to main instead.
Writes swe/<model>__swe-mini__<ts>/{meta.json,results.csv} in the dashboard, tests, builds,
commits and pushes.
"""
import json, os, re, shutil, subprocess, sys

REPO = "/data/llm-server"
DASH = "/data/repos/llm-benchmark-dashboard"
GH = "https://github.com/quirq-gates/llm-server-rtx-pro-6000"
ENV = {**os.environ, "PATH": "/data/tools/node/bin:" + os.environ["PATH"],
       "GIT_AUTHOR_NAME": "quirq-gates", "GIT_AUTHOR_EMAIL": "333820652+quirq-gates@users.noreply.github.com",
       "GIT_COMMITTER_NAME": "quirq-gates", "GIT_COMMITTER_EMAIL": "333820652+quirq-gates@users.noreply.github.com"}
TRAILER = "\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"


def sh(cmd, cwd, check=True):
    return subprocess.run(cmd, cwd=cwd, env=ENV, check=check, text=True, capture_output=True).stdout


def thinking(body, model):
    if "reasoning_effort" in body:
        return f"Reasoning effort {body['reasoning_effort']}"
    if body.get("chat_template_kwargs", {}).get("enable_thinking") is False:
        return "Thinking off"
    return "Model's default thinking (no request overrides)"


def main():
    src = os.path.abspath(sys.argv[1]); no_push = "--no-push" in sys.argv; loose = "--allow-unpublished" in sys.argv
    model, run = os.path.basename(os.path.dirname(src)), os.path.basename(src)
    if not re.fullmatch(r"\d{8}-\d{6}", run):
        raise SystemExit(f"{run}: labelled run (smoke/invalid/...), not published")
    meta = json.load(open(f"{src}/meta.json")); s = json.load(open(f"{src}/summary.json"))
    if meta.get("container_network") != "none":
        raise SystemExit(f"{run}: container network was not off; not a valid run")
    if s["tasks"] != 50:
        raise SystemExit(f"{run}: {s['tasks']} tasks, expected all 50")
    rel = f"benchmarks/swe/results/{model}/{run}"
    sh(["git", "fetch", "-q", "origin"], REPO)
    sha = sh(["git", "log", "-1", "--format=%H", "origin/main", "--", f"{rel}/summary.json"], REPO).strip()
    if not sha and not loose:
        raise SystemExit(f"{rel} is not in the benchmark repo yet; wait for the SWE session to publish it")
    ref = sha or "main"
    sid = f"{model}__swe-mini__{run}"
    out = os.path.join(DASH, "swe", sid); os.makedirs(out, exist_ok=True)
    shutil.copy(f"{src}/results.csv", out)
    shutil.copy("/data/benchmarks/swe/tasks.csv", os.path.join(DASH, "swe", "tasks.csv"))
    extra = meta.get("extra_body", {})
    mode = s.get("mode") or meta.get("mode") or "text"   # runs before the field existed are text mode
    dm = {
        "swe_id": sid, "benchmark": "swe-bench-verified-mini", "name": "SWE-bench Verified Mini",
        "date": f"{run[:4]}-{run[4:6]}-{run[6:8]}T{run[9:11]}:{run[11:13]}:{run[13:15]}Z", "model_id": model,
        **{k: s[k] for k in ["tasks", "resolved", "resolved_pct", "outcomes", "by_difficulty", "by_repo", "median_steps",
                             "median_wall_s", "median_max_context_tokens", "format_errors", "output_tokens", "prompt_tokens",
                             "agent_seconds", "grade_seconds"] if k in s},
        "mode": mode,
        "workers": meta.get("workers"), "step_limit": meta.get("step_limit"), "max_tokens": meta.get("max_tokens"),
        "settings": [thinking(extra, model) + (f" ({json.dumps(extra)})" if extra else ""),
                     (f"{meta.get('agent')}: text mode, one shell command per turn in a fenced block, up to {meta.get('step_limit')} steps"
                      if mode == "text" else
                      f"{meta.get('agent')}: tool-call mode, a bash tool called through the API's tool calling, up to {meta.get('step_limit')} steps"),
                     f"Up to {meta.get('max_tokens'):,} tokens per reply, {meta.get('workers')} tasks at once",
                     "Task containers have no network; graded by " + str(meta.get("grader")),
                     f"vLLM image {meta.get('image')}"],
        "source": f"{GH}/tree/{ref}/{rel}",
        "conv_base": f"{GH}/blob/{ref}/{rel}/trajectories",
    }
    json.dump(dm, open(f"{out}/meta.json", "w"), indent=2, ensure_ascii=False)
    print(sh(["npm", "test", "--silent"], DASH)[-120:])
    print(sh(["npm", "run", "build", "--silent"], DASH))
    if no_push:
        print("not committed (--no-push)"); return
    sh(["git", "add", "swe"], DASH)
    sh(["git", "commit", "-q", "-m", f"Add {model} SWE-bench Verified Mini: {s['resolved']} of 50 resolved" + TRAILER], DASH)
    sh(["git", "pull", "-q", "--rebase", "origin", "main"], DASH)
    sh(["git", "push", "-q", "origin", "HEAD"], DASH)
    print(f"published {sid}: {s['resolved']}/50, links pinned to {ref[:7]}")


main()
