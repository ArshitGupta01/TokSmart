"""Small local check: answer questions from whole files versus TokSmart's graph brief.

Uses a model served by Ollama on this machine, so nothing leaves it. Token counts are the
ones Ollama reports for each prompt. This is a handful of questions about this repository,
not a general claim about savings.

    python benchmark/ollama_check.py --model qwen3.5:4b --browser
"""

from __future__ import annotations

import argparse
import json
import os
import re
import socket
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OLLAMA = "http://127.0.0.1:11434/api/chat"

# (file that holds the answer, question, pattern a correct answer contains)
QUESTIONS = (
    (
        "token_budget.py",
        "How many tokens per turn does chat_framing_overhead add?",
        r"\b25\b",
    ),
    (
        "migration.py",
        "In the migrate function, what happens when the destination file already exists?",
        r"(?i)(no overwrite|not? permitted|already exists|error|refus)",
    ),
    (
        "data_ops.py",
        "What permission mode does copy_database use when it reserves the new target file?",
        r"(0o)?600\b",
    ),
    (
        "onboarding.py",
        "What timeout in seconds does connection_test give the server subprocess?",
        r"\b20\b",
    ),
    (
        "watcher.py",
        "What is the default full_interval of ProjectWatcher.__init__?",
        r"\b300(\.0)?\b",
    ),
    (
        "lean.py",
        "At most how many rows does the proposals function in lean list?",
        r"\b(20|twenty)\b",
    ),
)


# Written after ranking was adjusted against QUESTIONS, and not used to tune it.
HELD_OUT = (
    (
        "learning.py",
        "Which two outcome values does complete_task accept?",
        r"(?is)success.*fail|fail.*success",
    ),
    (
        "dashboard.py",
        "What node limit does read_graph pass to get_master_graph?",
        r"\b500\b",
    ),
    (
        "token_budget.py",
        "Which environment variable tells counter where the tokenizer file is?",
        r"LAZYTOKEN_TOKENIZER_FILE",
    ),
    (
        "dashboard.py",
        "Which hosted websites are allowed to check whether the local server is healthy?",
        r"(?i)toksmart\.vercel\.app",
    ),
)


# Added after the last ranking change and run once, with no tuning afterwards.
FRESH = (
    (
        "diagnostics.py",
        "What timeout in seconds does the socket check on port 8765 use?",
        r"\b0?\.2\b",
    ),
    ("dashboard.py", "What is the largest request body in bytes that do_POST accepts?", r"16,?384"),
    ("dashboard.py", "What timeout does the Handler class set for requests?", r"\b(10|ten)\b"),
    (
        "diagnostics.py",
        "What block size is used when report hashes a file?",
        r"(?i)(1024 ?\* ?1024|1 ?mi?b\b|1,?048,?576|megabyte)",
    ),
    ("retrieval_eval.py", "What range of values may k take in evaluate?", r"(?s)\b1\b.*\b100\b"),
    (
        "retrieval_eval.py",
        "What error does evaluate raise when relevant or predicted repeats an ID?",
        r"(?i)duplicate",
    ),
    ("app_entry.py", "What argument is added when app_entry runs with no arguments?", r"help"),
    (
        "frameworks.py",
        "Which dependency file names does the update function in frameworks inspect?",
        r"package\.json|pyproject\.toml",
    ),
    ("onboarding.py", "What suffix does the backup file written during setup end with?", r"\.bak"),
    ("dashboard.py", "How is the dashboard review_token generated?", r"token_urlsafe"),
)
SETS = {"original": QUESTIONS, "held-out": HELD_OUT, "fresh": FRESH}


def ask(model, question, context):
    body = {
        "model": model,
        "stream": False,
        "think": False,
        "options": {"temperature": 0, "seed": 7, "num_ctx": 16384, "num_predict": 160},
        "messages": [
            {
                "role": "system",
                "content": "Answer from the code given. Reply in one short sentence.",
            },
            {"role": "user", "content": f"{context}\n\nQuestion: {question}"},
        ],
    }
    request = urllib.request.Request(
        OLLAMA, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"}
    )
    started = time.monotonic()
    with urllib.request.urlopen(request, timeout=600) as reply:
        data = json.load(reply)
    return {
        "answer": data["message"]["content"].strip(),
        "prompt_tokens": data.get("prompt_eval_count", 0),
        "reply_tokens": data.get("eval_count", 0),
        "seconds": round(time.monotonic() - started, 1),
    }


def pick_spans(question, lines):
    """Ranges to read: the functions the question names, else the first two code results."""
    sys.path.insert(0, str(ROOT))
    import features

    spans = []
    for line in lines:
        match = re.match(r"^(.+?):(\d+)(?:-(\d+))? (\S+)$", line)
        if match and not features._is_test_path(match[1]):
            spans.append(match)
    asked = question.casefold()
    named = [
        m
        for m in spans
        if re.search(rf"\b{re.escape(m[4].rsplit('.', 1)[-1].casefold())}\b", asked)
    ]
    return [(m[1], int(m[2]), min(int(m[3] or m[2]), int(m[2]) + 79)) for m in named or spans[:2]]


def graph_context(source, question, reads=3):
    """The brief, then only the line ranges it points to."""
    brief = source.brief(question)
    blocks, covered = [], []
    for path, start, end in pick_spans(question, brief.get("results", [])):
        if any(p == path and start >= s and end <= e for p, s, e in covered):
            continue
        text = source.read(path, start, end)
        if text is None:
            continue
        covered.append((path, start, end))
        blocks.append(f"# {path}\n{text}")
        if len(blocks) == reads:
            break
    return "Locations:\n" + json.dumps(brief, separators=(",", ":")) + "\n\n" + "\n\n".join(blocks)


class SourceCheckout:
    """TokSmart called in process from this source tree."""

    label = "source checkout"

    def __init__(self, home):
        sys.path.insert(0, str(ROOT))
        os.environ["KN_HOME"] = home
        import kn

        self.kn = kn
        self.db = kn.connect()
        kn.sync(ROOT, self.db)

    def brief(self, question):
        import broker

        args = {"project": str(ROOT), "task": question, "mode": "balanced", "lean": True}
        return broker.task_context(self.kn, args, self.db)

    def read(self, path, start, end):
        import features
        import lean

        args = {"project": str(ROOT), "path": path, "start_line": start, "end_line": end}
        found = features.inspect_source(self.kn, args, self.db)
        return None if "error" in found else lean.inspect_source(found)["source"]

    def close(self):
        self.db.close()


class InstalledApp:
    """A built TokSmart executable, used the way an assistant uses it: over stdio MCP."""

    def __init__(self, executable, home):
        self.label = f"installed app over MCP ({Path(executable).name})"
        env = {**os.environ, "KN_HOME": home, "LAZYTOKEN_DISABLE_AUTOWATCH": "1"}
        subprocess.run(
            [executable, "add", str(ROOT)], env=env, check=True, capture_output=True, timeout=300
        )
        self.process = subprocess.Popen(
            [executable, "mcp"],
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            encoding="utf-8",
        )
        self.number = 0
        self.session = 0
        self.request("initialize", {"protocolVersion": "2025-06-18"})

    def request(self, method, params):
        self.number += 1
        message = {"jsonrpc": "2.0", "id": self.number, "method": method, "params": params}
        self.process.stdin.write(json.dumps(message) + "\n")
        self.process.stdin.flush()
        return json.loads(self.process.stdout.readline())["result"]

    def tool(self, name, arguments):
        reply = self.request("tools/call", {"name": name, "arguments": arguments})
        return json.loads(reply["content"][0]["text"])

    def brief(self, question):
        # Each question is its own session, so nothing is withheld as already seen.
        self.session += 1
        args = {
            "project": str(ROOT),
            "task": question,
            "mode": "balanced",
            "session_id": f"check-{self.session}",
        }
        return self.tool("get_task_context", args)

    def read(self, path, start, end):
        args = {"project": str(ROOT), "path": path, "start_line": start, "end_line": end}
        return self.tool("inspect_source_range", args).get("source")

    def close(self):
        self.process.stdin.close()
        self.process.wait(timeout=30)


class BrowserDashboard(SourceCheckout):
    """Briefs come from the local web dashboard, the same request its task bar makes."""

    label = "browser dashboard over HTTP"

    def __init__(self, home):
        super().__init__(home)
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        self.base = f"http://127.0.0.1:{port}"
        self.server = subprocess.Popen(
            [sys.executable, str(ROOT / "kn.py"), "dashboard", "--port", str(port), "--no-browser"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        for _ in range(100):
            try:
                with urllib.request.urlopen(self.base + "/api/health", timeout=1):
                    return
            except OSError:
                time.sleep(0.2)
        self.close()
        raise RuntimeError("The local dashboard did not start.")

    def brief(self, question):
        query = urllib.parse.urlencode({"project": str(ROOT), "task": question})
        with urllib.request.urlopen(f"{self.base}/api/preview?{query}", timeout=60) as reply:
            return json.load(reply)["reply"]

    def close(self):
        self.server.terminate()
        self.server.wait(timeout=30)
        super().close()


def run(model, questions, app=None, browser=False):
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as home:
        os.environ["LAZYTOKEN_DISABLE_AUTOWATCH"] = "1"
        if app:
            source = InstalledApp(app, home)
        else:
            source = (BrowserDashboard if browser else SourceCheckout)(home)
        print(f"TokSmart: {source.label}", flush=True)
        rows = []
        try:
            for path, question, expected in questions:
                contexts = {
                    "whole_file": f"# {path}\n" + (ROOT / path).read_text(encoding="utf-8"),
                    "toksmart": graph_context(source, question),
                }
                row = {"file": path, "question": question}
                for arm, context in contexts.items():
                    result = ask(model, question, context)
                    result["correct"] = bool(re.search(expected, result["answer"]))
                    row[arm] = result
                    print(
                        f"{path:16} {arm:11} {result['prompt_tokens']:>6} prompt tokens  "
                        f"{'right' if result['correct'] else 'WRONG'}  {result['answer'][:90]}",
                        flush=True,
                    )
                rows.append(row)
        finally:
            source.close()
    totals = {
        arm: {
            "prompt_tokens": sum(r[arm]["prompt_tokens"] for r in rows),
            "reply_tokens": sum(r[arm]["reply_tokens"] for r in rows),
            "correct": sum(r[arm]["correct"] for r in rows),
            "seconds": round(sum(r[arm]["seconds"] for r in rows), 1),
        }
        for arm in ("whole_file", "toksmart")
    }
    return {
        "model": model,
        "toksmart": source.label,
        "questions": len(rows),
        "totals": totals,
        "rows": rows,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--model", default="qwen3.5:4b")
    parser.add_argument("--out", help="Also write the full record to this new JSON file")
    parser.add_argument("--set", choices=[*SETS, "all"], default="all", help="Question set")
    how = parser.add_mutually_exclusive_group()
    how.add_argument("--browser", action="store_true", help="Get briefs from the web dashboard")
    how.add_argument("--app", help="Use a built TokSmart executable over MCP instead")
    options = parser.parse_args()
    names = list(SETS) if options.set == "all" else [options.set]
    questions = [q for name in names for q in SETS[name]]
    report = run(options.model, questions, options.app, options.browser)
    offset = 0
    report["sets"] = {}
    for name in names:
        rows = report["rows"][offset : offset + len(SETS[name])]
        offset += len(rows)
        report["sets"][name] = {
            "questions": len(rows),
            **{
                arm: {
                    "prompt_tokens": sum(r[arm]["prompt_tokens"] for r in rows),
                    "correct": sum(r[arm]["correct"] for r in rows),
                }
                for arm in ("whole_file", "toksmart")
            },
        }
    print(json.dumps({"sets": report["sets"], "totals": report["totals"]}, indent=2))
    if options.out:
        with open(options.out, "x", encoding="utf-8") as handle:
            json.dump(report, handle, indent=2)
