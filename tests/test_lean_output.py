"""Compact MCP replies, automatic session deduplication and saved-state recovery."""

import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import broker
import features
import kn


def encoded(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


class LeanOutputTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "shop"
        self.root.mkdir()
        (self.root / "store.py").write_text(
            "class SessionStore:\n"
            "    def expire_session(self, key):\n"
            "        password = 'hunter2-do-not-send'\n"
            "        return key\n",
            encoding="utf-8",
        )
        (self.root / "handlers.py").write_text(
            "from store import SessionStore\n\n"
            "def logout(key):\n"
            "    return SessionStore().expire_session(key)\n",
            encoding="utf-8",
        )
        self.db = kn.connect(Path(self.temp.name) / "lean.sqlite3")
        kn.sync(self.root, self.db)
        self.project = str(self.root.resolve())

    def tearDown(self):
        self.db.close()
        self.temp.cleanup()

    def task(self, **extra):
        return {"project": self.project, "task": "SessionStore expire session", **extra}

    def serve(self, *calls, lean_replies=True):
        """Run one MCP server process worth of tool calls and decode each reply."""
        requests = [
            {
                "jsonrpc": "2.0",
                "id": number,
                "method": "tools/call",
                "params": {"name": name, "arguments": arguments},
            }
            for number, (name, arguments) in enumerate(calls, 1)
        ]
        output = io.StringIO()
        with (
            patch("sys.stdin", io.StringIO("\n".join(json.dumps(r) for r in requests))),
            patch("sys.stdout", output),
        ):
            kn.rpc_server(self.db, compact=True, lean_replies=lean_replies)
        replies = [json.loads(row) for row in output.getvalue().splitlines()]
        return [json.loads(reply["result"]["content"][0]["text"]) for reply in replies]

    def local(self, action, **payload):
        return ("lazytoken", {"action": action, "payload": {"project": self.project, **payload}})

    def test_task_context_reply_is_much_smaller_and_within_budget(self):
        full = broker.task_context(kn, self.task(budget=600), self.db)
        small = broker.task_context(kn, self.task(budget=600, lean=True), self.db)
        self.assertLess(len(encoded(small)), len(encoded(full)) / 3)
        self.assertLessEqual(kn.estimate(encoded(small)), 600)
        self.assertIn("store.py:1-4 SessionStore", small["results"])
        self.assertTrue(set(small) <= {"results", "callers", "imports", "frameworks", "truncated"})

    def test_tight_budget_fits_more_results_when_compact(self):
        methods = [f"    def expire_session_{n}(self): pass" for n in range(12)]
        (self.root / "sessions.py").write_text(
            "\n".join(["class Sessions:", *methods]), encoding="utf-8"
        )
        kn.sync(self.root, self.db)
        # Naming no symbol keeps the named-match limit out of this packing comparison.
        request = {"project": self.project, "task": "expire session", "budget": 200}
        full = broker.task_context(kn, request, self.db)
        small = broker.task_context(kn, {**request, "lean": True}, self.db)
        self.assertGreater(len(small["results"]), len(full["results"]))
        self.assertLessEqual(kn.estimate(encoded(small)), 200)

    def test_every_small_budget_returns_a_reply_that_fits(self):
        methods = [f"    def expire_session_{n}(self): pass" for n in range(40)]
        (self.root / "sessions.py").write_text(
            "\n".join(["class Sessions:", *methods]), encoding="utf-8"
        )
        kn.sync(self.root, self.db)
        for budget in range(100, 261):
            reply = broker.task_context(
                kn, self.task(budget=budget, mode="deep", lean=True), self.db
            )
            self.assertNotIn("error", reply, budget)
            self.assertLessEqual(kn.estimate(encoded(reply)), budget)

    def test_server_deduplicates_without_a_client_session_id(self):
        first, again, resent = self.serve(
            ("get_task_context", self.task()),
            ("get_task_context", self.task()),
            ("get_task_context", self.task(include_seen=True)),
        )
        self.assertTrue(first["results"])
        self.assertEqual(again["results"], [])
        self.assertEqual(again["suppressed_seen"], len(first["results"]))
        self.assertIn("include_seen", again["note"])
        self.assertNotIn("imports", again)
        self.assertLess(len(encoded(again)), 150)
        self.assertEqual(resent["results"], first["results"])

    def test_new_server_process_starts_with_a_fresh_session(self):
        first = self.serve(("get_task_context", self.task()))[0]
        second = self.serve(("get_task_context", self.task()))[0]
        self.assertEqual(second["results"], first["results"])

    def test_side_information_is_sent_once_per_session_and_not_counted(self):
        first, second, checkpoint = self.serve(
            ("get_task_context", {"project": self.project, "task": "SessionStore logout"}),
            ("get_task_context", {"project": self.project, "task": "logout handlers"}),
            self.local("checkpoint"),
        )
        self.assertIn("handlers.py imports store", first["results"])
        self.assertNotIn("imports", second)
        self.assertNotIn("frameworks", second)
        rows = self.db.execute(
            "SELECT count(*) FROM context_session_items WHERE item_key NOT LIKE 'meta:%'"
        ).fetchone()[0]
        self.assertEqual(checkpoint["supplied_items"], rows)

    def test_verbose_and_full_output_keep_the_complete_shape(self):
        verbose = self.serve(("get_task_context", self.task(verbose=True)))[0]
        full = self.serve(("get_task_context", self.task()), lean_replies=False)[0]
        for reply in (verbose, full):
            self.assertIn("used_tokens", reply)
            self.assertIsInstance(reply["results"][0], dict)

    def test_impact_source_and_search_replies_are_compact(self):
        calls = (
            (
                "inspect_impact",
                {"project": self.project, "target": "SessionStore.expire_session"},
            ),
            (
                "inspect_source_range",
                {"project": self.project, "path": "store.py", "start_line": 1, "end_line": 4},
            ),
            self.local("search", query="SessionStore"),
        )
        impact, source, search = self.serve(*calls)
        full_impact, full_source, full_search = self.serve(*calls, lean_replies=False)
        for small, full in ((impact, full_impact), (source, full_source), (search, full_search)):
            self.assertLess(len(encoded(small)), len(encoded(full)))
        self.assertLess(len(encoded(impact)), len(encoded(full_impact)) / 3)
        self.assertEqual(impact["caller_count"], full_impact["inbound_call_count"])
        self.assertIn("handlers.py", encoded(impact))
        self.assertTrue(source["source"].startswith("1|class SessionStore:\n2|"))
        self.assertIn("[redacted: possible credential]", source["source"])
        self.assertNotIn("hunter2", encoded(source))
        self.assertIn("store.py:1 SessionStore", search["results"])

    def test_brief_gives_line_ranges_and_one_step_of_callers(self):
        reply = broker.task_context(
            kn, {"project": self.project, "task": "expire_session", "lean": True}, self.db
        )
        self.assertEqual(reply["results"][0], "store.py:2-4 SessionStore.expire_session")
        self.assertTrue(
            any("handlers.py" in line for line in reply.get("callers", []) + reply["results"])
        )

    def test_a_named_function_outranks_files_matching_its_parts(self):
        (self.root / "tests").mkdir()
        noise = "".join(f"def test_connection_{n}():\n    pass\n" for n in range(20))
        (self.root / "tests" / "test_connection.py").write_text(noise, encoding="utf-8")
        (self.root / "setup_check.py").write_text(
            "def connection_test():\n    return 20\n", encoding="utf-8"
        )
        kn.sync(self.root, self.db)
        reply = broker.task_context(
            kn,
            {"project": self.project, "task": "What does connection_test return?", "lean": True},
            self.db,
        )
        self.assertEqual(reply["results"][0], "setup_check.py:1-2 connection_test")
        self.assertLessEqual(len(reply["results"]), 6)

    def test_preview_reports_savings_and_leaves_no_trace(self):
        before = self.db.total_changes
        preview = broker.preview_context(kn, self.db, self.project, "expire_session")
        self.assertEqual(self.db.total_changes, before)
        self.assertGreater(preview["file_tokens"], 0)
        self.assertEqual(preview["spans"][0], {"path": "store.py", "start": 2, "end": 4})

    def test_code_graph_links_files_by_imports(self):
        graph = broker.code_graph(kn, self.db, self.project)
        self.assertEqual({f["path"] for f in graph["files"]}, {"handlers.py", "store.py"})
        self.assertIn(
            ("handlers.py", "store.py", "imports"),
            {(link["source"], link["target"], link["kind"]) for link in graph["links"]},
        )

    def test_module_constants_can_be_found_and_read(self):
        (self.root / "origins.py").write_text(
            'ALLOWED_ORIGINS = {\n    "https://example.test",\n}\n', encoding="utf-8"
        )
        kn.sync(self.root, self.db)
        reply = broker.task_context(
            kn, {"project": self.project, "task": "allowed origins", "lean": True}, self.db
        )
        self.assertIn("origins.py:1-3 ALLOWED_ORIGINS", reply["results"])

    def test_ordinary_words_are_not_taken_for_symbol_names(self):
        exact, modules = features._named_targets("which function handles the login in the app")
        self.assertNotIn("handles", exact)
        self.assertNotIn("the", modules)

    def test_code_graph_resolves_package_and_relative_imports(self):
        package = self.root / "pkg"
        package.mkdir()
        (package / "__init__.py").write_text("", encoding="utf-8")
        (package / "util.py").write_text("def helper():\n    pass\n", encoding="utf-8")
        (package / "main.py").write_text("from .util import helper\n", encoding="utf-8")
        (self.root / "app.py").write_text(
            "import pkg\nfrom pkg.util import helper\n", encoding="utf-8"
        )
        kn.sync(self.root, self.db)
        links = {
            (link["source"], link["target"])
            for link in broker.code_graph(kn, self.db, self.project)["links"]
            if link["kind"] == "imports"
        }
        self.assertIn(("pkg/main.py", "pkg/util.py"), links)
        self.assertIn(("app.py", "pkg/__init__.py"), links)
        self.assertIn(("app.py", "pkg/util.py"), links)

    def test_methods_are_listed_once(self):
        results = self.serve(("get_task_context", self.task()))[0]["results"]
        self.assertIn("store.py:2-4 SessionStore.expire_session", results)
        self.assertNotIn("store.py:2-4 expire_session", results)
        self.assertNotIn("store.py:2 expire_session", results)

    def test_impact_lists_production_callers_before_tests(self):
        (self.root / "tests").mkdir()
        calls = "".join(f"def test_{n}():\n    audit()\n" for n in range(40))
        (self.root / "tests" / "test_audit.py").write_text(calls, encoding="utf-8")
        (self.root / "zz_service.py").write_text("def run():\n    audit()\n", encoding="utf-8")
        (self.root / "audit.py").write_text("def audit():\n    pass\n", encoding="utf-8")
        kn.sync(self.root, self.db)
        reply = self.serve(("inspect_impact", {"project": self.project, "target": "audit"}))[0]
        listed = encoded([reply.get("callers"), reply.get("unresolved")])
        self.assertIn("zz_service.py", listed)

    def test_errors_pass_through_unchanged(self):
        reply = self.serve(("inspect_impact", {"project": "missing", "target": "x"}))[0]
        self.assertIn("error", reply)

    def test_saved_state_is_recovered_after_a_restart(self):
        saved = self.serve(
            self.local(
                "checkpoint",
                goal="Expire sessions after logout",
                decisions=[{"decision": "Keep SessionStore API", "rationale": "two callers"}],
                blockers=["Need TTL value"],
                test_outcomes=[{"test_name": "test_logout", "outcome": "fail", "exit_code": 1}],
                breadcrumbs=["Next: edit store.py"],
            )
        )[0]
        self.assertEqual(saved["goal"], "Expire sessions after logout")

        recovered = self.serve(self.local("checkpoint"))[0]
        self.assertEqual(recovered["session_id"], saved["session_id"])
        self.assertIn("earlier session", recovered["note"])
        self.assertEqual(recovered["goal"], "Expire sessions after logout")
        self.assertEqual(recovered["decisions"], ["Keep SessionStore API (two callers)"])
        self.assertEqual(recovered["open_blockers"], ["Need TTL value"])
        self.assertEqual(recovered["tests"], ["test_logout: fail (exit 1)"])
        self.assertEqual(recovered["notes"], ["Next: edit store.py"])
        self.assertLessEqual(kn.estimate(encoded(recovered)), 600)

    def test_checkpoint_summary_respects_its_budget(self):
        decisions = [f"Decision number {n} about expiry handling " * 3 for n in range(60)]
        reply = self.serve(self.local("checkpoint", decisions=decisions, budget=200))[0]
        self.assertLessEqual(kn.estimate(encoded(reply)), 200)
        self.assertGreater(reply["omitted"], 0)
        # Newest decisions are kept first.
        self.assertIn("Decision number 59", reply["decisions"][0])
        stored = self.db.execute("SELECT count(*) FROM session_decisions").fetchone()[0]
        self.assertEqual(stored, 60)

    def test_asset_ids_are_not_reported_as_files(self):
        self.db.execute(
            "INSERT INTO context_session_items VALUES(?,?,?,?,?)",
            (self.project, "s", "asset:42", "", int(time.time())),
        )
        self.db.commit()
        result = broker.session_checkpoint(
            kn, {"project": self.project, "session_id": "s"}, self.db
        )
        self.assertEqual(result["observed_state"]["files"], [])

    def test_pruning_removes_only_old_fingerprints(self):
        old = int(time.time()) - 40 * 86400
        self.db.executemany(
            "INSERT INTO context_session_items VALUES(?,?,?,?,?)",
            [
                (self.project, "old", "file:store.py", "", old),
                (self.project, "new", "file:store.py", "", int(time.time())),
            ],
        )
        self.db.commit()
        broker.session_checkpoint(
            kn, {"project": self.project, "session_id": "old", "goal": "kept"}, self.db
        )
        self.assertEqual(broker.prune_session_items(self.db), 1)
        self.assertEqual(
            self.db.execute("SELECT goal FROM task_sessions WHERE session_id='old'").fetchone()[0],
            "kept",
        )

    def test_sync_reply_counts_skipped_files_without_listing_them(self):
        for number in range(30):
            (self.root / f"blob{number}.py").write_bytes(b"\0binary")
        reply = self.serve(("sync_project", {"root": self.project}))[0]
        self.assertEqual(reply["skipped_count"], 30)
        self.assertNotIn("skipped", reply)
        self.assertNotIn("language_breakdown", reply)

    def test_completed_task_is_stored_and_listed_in_one_line(self):
        saved, listed = self.serve(
            self.local(
                "complete_task",
                task="Expire sessions",
                resolution="Call expire_session from logout.",
                evidence="test_logout passes",
                outcome="success",
                paths=["store.py"],
            ),
            self.local("proposals"),
        )
        self.assertEqual(saved["status"], "pending")
        self.assertEqual(len(listed["proposals"]), 1)
        self.assertIn("[pending, current] lesson Expire sessions", listed["proposals"][0])


class McpCommandTests(unittest.TestCase):
    def tools(self, *flags):
        with tempfile.TemporaryDirectory() as temp:
            result = subprocess.run(
                [sys.executable, str(Path(kn.__file__)), "mcp", *flags],
                input=json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list"}) + "\n",
                capture_output=True,
                text=True,
                timeout=30,
                env={**os.environ, "KN_HOME": temp, "LAZYTOKEN_DISABLE_AUTOWATCH": "1"},
            )
        return json.loads(result.stdout.splitlines()[0])["result"]["tools"]

    def test_compact_catalog_is_the_default(self):
        default = self.tools()
        self.assertEqual(default, self.tools("--compact-tools"))
        full = self.tools("--full-tools")
        self.assertLess(len(default), len(full))
        self.assertLess(len(json.dumps(default)), len(json.dumps(full)) / 3)

    def test_earlier_tool_names_still_work(self):
        with tempfile.TemporaryDirectory() as temp:
            db = kn.connect(Path(temp) / "alias.sqlite3")
            try:
                for name in ("toksmart", "lazytoken", "repomind"):
                    reply = kn.call(name, {"action": "benchmark_list", "payload": {}}, db)
                    self.assertNotIn("error", reply, name)
            finally:
                db.close()

    def test_catalog_documents_how_to_save_state(self):
        local = next(tool for tool in kn.mcp_tools(True) if tool["name"] == "toksmart")
        for field in ("goal", "decisions", "blockers", "test_outcomes", "complete_task"):
            self.assertIn(field, local["description"])


if __name__ == "__main__":
    unittest.main()
