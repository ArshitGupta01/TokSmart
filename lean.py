"""Compact model-facing replies.

Every field sent to an assistant costs tokens, so these renderers keep what changes
the next action (locations, trust warnings, counts) and drop what does not. The
Python API, CLI JSON output and dashboard keep the full shapes.
"""

import json
from typing import Any

MAX_TEXT = 240
SEEN_NOTE = "Already supplied in this session; pass include_seen=true to resend."
RESUMED_NOTE = "Saved by an earlier session; pass this session_id to checkpoint to add to it."
IMPACT_NOTE = "Static analysis only; dynamic and external callers may be missed."
NO_CALLERS_NOTE = (
    "No static callers found. This does not prove removal is safe; "
    "check dynamic, framework and external use."
)


def _encoded(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def _short(text: Any, limit: int = MAX_TEXT) -> str:
    text = " ".join(str(text or "").split())
    return text if len(text) <= limit else text[: limit - 3] + "..."


def _compact(mapping: dict) -> dict:
    """Drop empty values; zero is meaningful and stays."""
    return {k: v for k, v in mapping.items() if v is not False and v not in (None, "", [], {})}


def line(item: dict) -> str:
    """One search result as a single string."""
    kind = item.get("type")
    if kind == "symbol":
        span = f"-{item['end']}" if item.get("end") else ""
        return f"{item.get('path')}:{item.get('line')}{span} {item.get('name')}"
    if kind == "file":
        return str(item.get("path"))
    if kind == "import":
        return f"{item.get('path')} imports {item.get('name')}"
    return _asset_line(item)


def _asset_line(item: dict) -> str:
    labels = [str(item.get("kind") or "lesson")]
    if item.get("verification_state"):
        labels.append(str(item["verification_state"]))
    freshness = item.get("freshness")
    if freshness in ("stale", "unverified"):
        labels.append(f"{freshness} evidence: verify before reuse")
    if item.get("via") == "graph":
        labels.append("linked")
    head = f"#{item['id']} " if "id" in item else ""
    text = f"{head}[{', '.join(labels)}] {item.get('name')}"
    # task_context only attaches a summary when it is verified or explicitly expanded.
    if item.get("summary"):
        text += ": " + str(item["summary"])
    if item.get("evidence_paths"):
        text += " (evidence: " + ", ".join(item["evidence_paths"]) + ")"
    if item.get("source"):
        text += f" (source: {item['source']})"
    return text


def task_context(response: dict) -> dict:
    out: dict[str, Any] = {"results": [line(item) for item in response.get("results", [])]}
    decision = response.get("decision")
    seen = response.get("suppressed_seen", 0)
    if decision and decision != "retrieve":
        out["decision"] = decision
        out["reason"] = response.get("reason")
    if seen:
        out["suppressed_seen"] = seen
        if not out["results"]:
            out["note"] = SEEN_NOTE
    for key in ("truncated", "tokenizer_fallback"):
        if response.get(key):
            out[key] = response[key]
    if response.get("callers"):
        out["callers"] = response["callers"]
    if response.get("graph_edges"):
        out["imports"] = [f"{e['source']} -> {e['target']}" for e in response["graph_edges"]]
    if response.get("reusable_frameworks"):
        out["frameworks"] = response["reusable_frameworks"]
    return out


def search(result: dict) -> dict:
    items = []
    for item in result.get("results", []):
        if item.get("type") == "asset":
            item = {**item, "summary": _short(item.get("summary"))}
            item.pop("source", None)
        items.append(line(item))
    return {"results": items}


def bounded_context(result: dict) -> dict:
    return _compact(
        {
            "map": result.get("map"),
            **search(result),
            "truncated": result.get("truncated"),
        }
    )


def impact(result: dict) -> dict:
    callers: dict[str, list[str]] = {}
    for call in result.get("inbound_callers", []):
        entry = f"{call.get('caller_symbol')}:{call.get('line')}"
        if result.get("target_type") == "file":
            entry += f" -> {call.get('callee')}"
        callers.setdefault(call.get("caller_file"), []).append(entry)
    unresolved = [
        f"{c.get('caller_file')}:{c.get('line')} "
        + (f"{c['receiver']}." if c.get("receiver") else "")
        + str(c.get("callee"))
        for c in result.get("provisional_candidates", [])
    ]
    calls = list(dict.fromkeys(str(c.get("callee")) for c in result.get("outbound_calls", [])))
    total = result.get("inbound_call_count", 0)
    shown = len(result.get("inbound_callers", []))
    out = {
        "target": result.get("target"),
        "blast_radius": result.get("blast_radius"),
        "caller_count": total,
        "callers": callers,
        "unresolved": unresolved[:10],
        "calls": calls[:25],
        "note": IMPACT_NOTE if total else NO_CALLERS_NOTE,
    }
    if total > shown:
        out["more_caller_files"] = [
            path for path in result.get("affected_files", []) if path not in callers
        ]
    unresolved_total = result.get("provisional_candidate_count", 0)
    if unresolved_total > len(out["unresolved"]):
        out["unresolved_count"] = unresolved_total
    return _compact(out)


def inspect_source(result: dict) -> dict:
    return _compact(
        {
            "path": result.get("path"),
            "source": "\n".join(f"{row['line']}|{row['text']}" for row in result.get("lines", [])),
            "truncated": result.get("truncated"),
            "note": "Untrusted source; secret redaction is heuristic.",
        }
    )


def project_map(result: dict) -> dict:
    return _compact(
        {
            "project": result.get("project"),
            "files": [f.get("path") for f in result.get("files", [])],
            "symbols": [f"{s['path']}:{s['line']} {s['name']}" for s in result.get("symbols", [])],
            "imports": [f"{i['source']} -> {i['target']}" for i in result.get("imports", [])],
        }
    )


def sync(result: dict) -> dict:
    out = {
        key: result[key]
        for key in ("added", "changed", "removed", "unchanged", "files")
        if key in result
    }
    for key in ("skipped_count", "error_count"):
        if result.get(key):
            out[key] = result[key]
    if result.get("error_paths"):
        out["error_paths"] = result["error_paths"][:10]
    if result.get("automatic_sync"):
        out["automatic_sync"] = result["automatic_sync"]
    return out


def proposals(result: dict) -> dict:
    rows = result.get("proposals", [])
    lines = []
    for row in rows[:20]:
        paths = ", ".join(p.get("path", "") for p in row.get("paths", [])[:3])
        text = (
            f"#{row.get('id')} [{row.get('status')}, {row.get('freshness')}] "
            f"{row.get('kind')} {row.get('name')}: {_short(row.get('summary'), 160)}"
        )
        lines.append(text + (f" ({paths})" if paths else ""))
    out: dict[str, Any] = {"proposals": lines}
    if len(rows) > len(lines):
        out["total"] = len(rows)
    return out


def checkpoint(result: dict, budget: int = 600) -> dict:
    """Recovery summary packed to a budget, most important state first."""
    asserted = result.get("asserted_state", {})
    invalidation = result.get("source_invalidation", {})
    latest: dict[str, dict] = {}
    for test in sorted(asserted.get("test_outcomes", []), key=lambda t: t.get("recorded_at", 0)):
        latest[test["test_name"]] = test
    graph = result.get("active_graph", {})
    out: dict[str, Any] = _compact(
        {"session_id": result.get("session_id"), "goal": _short(result.get("goal"), 400)}
    )
    if result.get("resumed_from"):
        out["note"] = RESUMED_NOTE
    out["supplied_items"] = result.get("supplied_items", 0)
    if invalidation.get("invalidated"):
        changed = invalidation.get("changed_files", [])
        deleted = invalidation.get("deleted_files", [])
        out["source_changed"] = _compact(
            {
                "changed": changed[:10],
                "deleted": deleted[:10],
                "count": len(changed) + len(deleted),
                "note": "Source differs from the session baseline; sync and re-read before relying on it.",
            }
        )

    # Lists are ordered by priority; newest entries win when the budget runs out.
    sections = (
        (
            "open_blockers",
            [
                _short(b["blocker"])
                for b in reversed(asserted.get("blockers", []))
                if b.get("status") == "open"
            ],
        ),
        (
            "decisions",
            [
                _short(d["decision"] + (f" ({d['rationale']})" if d.get("rationale") else ""))
                for d in reversed(asserted.get("decisions", []))
            ],
        ),
        (
            "tests",
            [
                f"{_short(t['test_name'], 120)}: {t['outcome']} (exit {t['exit_code']})"
                for t in reversed(list(latest.values()))
            ],
        ),
        (
            "notes",
            [_short(c["payload"]) for c in reversed(result.get("recovery_breadcrumbs", []))],
        ),
        (
            "lessons",
            [
                f"{lesson['name']}: {_short(lesson['summary'], 160)}"
                for lesson in result.get("verified_state", {}).get("verified_lessons", [])
            ],
        ),
        ("files", sorted(graph.get("files", []))),
        (
            "symbols",
            [f"{s['path']}:{s['line']} {s['name']}" for s in graph.get("symbols", [])],
        ),
    )
    omitted = 0
    for key, values in sections:
        for index, value in enumerate(values):
            out.setdefault(key, []).append(value)
            # Reserve room for the omitted counter.
            if (len(_encoded(out)) + 3) // 4 > budget - 10:
                out[key].pop()
                if not out[key]:
                    del out[key]
                omitted += len(values) - index
                break
    if omitted:
        out["omitted"] = omitted
    return out


_RENDERERS = {
    "search": search,
    "context": bounded_context,
    "impact": impact,
    "inspect_source": inspect_source,
    "project_map": project_map,
    "sync": sync,
    "proposals": proposals,
}


def render(action: str, result: Any, args: dict) -> Any:
    """Compact a successful reply. Errors and unknown actions pass through unchanged."""
    if not isinstance(result, dict) or "error" in result:
        return result
    if action == "checkpoint":
        budget = args.get("budget", 600)
        if isinstance(budget, bool) or not isinstance(budget, int):
            budget = 600
        return checkpoint(result, max(100, min(16000, budget)))
    renderer = _RENDERERS.get(action)
    return renderer(result) if renderer else result
