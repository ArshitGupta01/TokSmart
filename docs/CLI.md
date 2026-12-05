# CLI reference

Commands below use the installed `toksmart` launcher. For source development, use `python app_entry.py COMMAND`; update, rollback and uninstall require a managed installation. Use `--help` after a command to inspect its arguments.

## Projects, context and dashboard

| Command                                                                  | Behavior                                                                                                                 |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `init [--project ABSOLUTE_PATH]`                                         | Initialize storage and discover clients read-only. Index only an explicitly supplied project. Safe to rerun.             |
| `add ABSOLUTE_PATH`                                                      | Index one explicitly selected existing repository.                                                                       |
| `sync [PATH]`                                                            | Sync one repository, or all previously selected repositories. Missing repositories preserve their indexes.               |
| `projects`                                                               | List indexed repositories, file and symbol counts, index errors, and folder availability without modifying data.         |
| `watch [start\|stop\|status\|run]`                                       | Control automatic synchronization. Defaults to status.                                                                   |
| `watch run [--interval SECONDS] [--debounce SECONDS]`                    | Run the worker in the terminal; defaults are 2 seconds and 1 second.                                                     |
| `search QUERY --project PATH`                                            | Search indexed metadata.                                                                                                 |
| `context --project PATH --task TEXT [--budget N] [--session-id ID]`      | Retrieve ranked task context with bounded payload and optional session deduplication.                                    |
| `context ... --expand-assets`                                            | Include full memory summaries and provenance within the budget; current verified summaries already appear when they fit. |
| `context ... --model NAME --strict-budget`                               | Require a matching configured offline tokenizer; refuse estimation fallback.                                             |
| `checkpoint --project PATH --session-id ID [--budget N]`                 | Return a compact recovery summary that fits the budget (default 600).                                                    |
| `checkpoint --project PATH --session-id ID --full`                       | Print every stored checkpoint field.                                                                                     |
| `checkpoint --project PATH --session-id ID --acknowledge-source`         | Accept the current indexed source as the session baseline after syncing and reviewing changes.                           |
| `mcp`                                                                    | Run the local stdio MCP server with the compact tool catalog and compact replies. `--compact-tools` is still accepted.   |
| `mcp --full-tools`                                                       | Advertise every tool. The larger catalog uses more of the assistant's context.                                           |
| `mcp --full-output`                                                      | Send full JSON replies and do not assign an automatic session ID.                                                        |
| `context --project PATH --task TEXT --prompt`                            | Output the task and useful bounded metadata as a prompt; does not run an agent.                                          |
| `setup --project PATH [--client codex] [--client antigravity] [--apply]` | Preview or apply indexing and optional client registration.                                                              |
| `setup --test-connection`                                                | Verify local MCP initialization and tool discovery.                                                                      |
| `setup --rollback RECEIPT`                                               | Restore unchanged managed configuration from its verified backup. Refuse newer edits.                                    |
| `doctor [--format json\|text\|table]`                                    | Check runtime, package integrity, storage, SQLite, clients, watcher and dashboard port. JSON is the default.             |
| `dashboard [--port N] [--no-browser]`                                    | Run the loopback-only 2D/3D graph; 3D loads on demand.                                                                   |
| `serve [--port N] [--no-browser]`                                        | Start the local server and connect the browser interface.                                                                |

The offline tokenizer is configured with `LAZYTOKEN_TOKENIZER_MODEL` and `LAZYTOKEN_TOKENIZER_FILE`. The operator must select a tokenizer matching the requested model. No tokenizer is downloaded automatically. Budgets cover the compact JSON payload, excluding transport/provider framing.

Checkpoint test outcomes are caller-reported, not independently verified. `clear_session` clears fingerprints by default; pass `include_state: true` to also delete the project's stored checkpoint state. Opening an older database creates a pre-migration backup; rolling back the application does not reverse the database schema.

See [client integration evidence](CLIENT_COMPATIBILITY.md) for tested client versions and the limits of the local setup check. Setup preview reports whether an existing registration exactly matches the suggested entry; it preserves existing configuration either way.

## Compact MCP replies

The MCP server and `context --prompt` send only what changes the assistant's next step. The Python API, the other CLI JSON output and the dashboard keep the full shapes.

| Reply | Contents |
| --- | --- |
| Task context | One line per result (`path:start-end name`) or lesson, one step of callers from the call graph, import links, and stale or unverified evidence warnings. Names written out in the task rank first. Weak code matches are dropped; `mode` sets how many locations can be returned (8, 14 or 30). |
| Repeated context | A count of omitted results and a hint to pass `include_seen`. Import links and framework names are also sent once per session. |
| Impact | Caller lines grouped by file with production code first, unresolved calls, callee names and a short uncertainty note. |
| Source range | One `line\|code` text block with the same credential redaction. |
| Search | Up to 8 result lines by default. |
| Checkpoint | Goal, source changes, open blockers, decisions, latest test results, notes, lessons and recent files, newest first, within `budget`. |
| Sync | Counts and up to 10 error paths. |

When a client omits `session_id`, the server assigns one for its own lifetime. After the assistant's chat is cleared or compacted, pass `include_seen: true` to receive earlier results again. Calling `checkpoint` with only the project after a restart returns the most recently saved state and its `session_id`; pass that ID to `checkpoint` to add to it. Add `"verbose": true` to any tool arguments (or a `lazytoken` payload) for one full reply. Deduplication records older than 30 days are removed when the server starts; saved goals, decisions, blockers, test results, notes and memories are kept.

To save state, call the `lazytoken` tool with action `checkpoint` and any of `goal`, `decisions`, `blockers`, `test_outcomes` or `breadcrumbs` in the payload.

## Installation and storage

| Command                                                      | Behavior                                                                                                                          |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `update [--version vX.Y.Z]`                                  | Download and verify an official release, retaining the prior version. Requires a published release.                               |
| `update --package ZIP --sha256 HASH`                         | Upgrade from an independently verified local archive.                                                                             |
| `rollback`                                                   | Select the prior app version; does not rewind database schema.                                                                    |
| `uninstall --yes [--remove-clients]`                         | Remove managed application files and the owned PATH entry, retaining data. Optional client cleanup refuses unrelated/newer edits. |
| `backup NEW_FILE`                                            | Create a verified independent SQLite copy, including committed WAL data. Never overwrite.                                         |
| `restore BACKUP --to DIRECTORY`                              | Restore to a new database file; never overwrite a destination.                                                                    |
| `migrate-data [--source OLD_DATABASE] [--apply]`             | Detect/preview or explicitly copy legacy storage; never merge or overwrite.                                                       |
| `migrate-data --rollback RECEIPT`                            | Remove an unchanged inactive migration copy, retaining source and backup.                                                         |
| `data-delete --confirm-directory ABSOLUTE_DEFAULT_DIRECTORY` | Explicitly delete only the inactive default database. Refuse legacy/override stores and WAL sidecars.                             |

Maintenance stops the background worker before touching executable versions. An existing watcher resumes after update/rollback or a rejected update, unless automatic startup is disabled. Uninstall preserves knowledge data by default. See [migration](MIGRATION.md) before moving or deleting storage.

## Structured actions and measurement

```powershell
toksmart toksmart proposals --json "@args.json"
```

The first `toksmart` is the executable; the second is the structured-action subcommand (aliases `toksmart`, `repomind`, and `lazytoken` are supported). `args.json` contains the action arguments, such as `{"project":"C:\\Projects\\MyApp"}`. Quote the `@` argument in PowerShell. Inline JSON is also supported.

Actions include `search`, `context`, `task_context`, `complete_task`, `propose`, `proposals`, `review`, `dependencies`, `discover`, `checkpoint`, `clear_session`, `inspect_source`, `benchmark_record`, `benchmark_runs`, `benchmark_list`, `policy` and `audit_scopes`. The CLI and local dashboard allow explicit operator review; MCP blocks review decisions.

`complete_task` requires project, task, outcome (`success` or `failure`), resolution, evidence and indexed evidence paths. It creates a pending suggestion, never a trusted memory automatically. `review` requires project, proposal ID and an explicit action: edit, approve, reject, revalidate or supersede.

| Command                                    | Behavior                                                            |
| ------------------------------------------ | ------------------------------------------------------------------- |
| `benchmark corpus`                         | Show the repeatable task protocol.                                  |
| `benchmark validate RUNS.json`             | Validate manually captured records.                                 |
| `benchmark export-json RUNS.json NEW_FILE` | Export validated records and comparisons without overwriting files. |
| `benchmark export-csv RUNS.json NEW_FILE`  | Export validated records with spreadsheet formula protection.       |
| `benchmark snapshot ROOT`                  | Inspect a clean Git revision without checking out or running tasks. |
| `evaluate LABELS.json --k N`               | Calculate retrieval metrics from supplied labels/predictions.       |

Measurements must distinguish synthetic, unknown and real provenance. Missing values are unknown, not zero. No command above runs coding agents. Real matched tasks require separate authorization; graph size and passing tests do not establish token savings.
