# @toksmart / toksmart npm package

TokSmart's npm command runs the local Python application. Node.js 18+ and Python 3.11+ must be installed. The package makes no model calls and does not download Python.

Create a publishable package from the current checkout in a new directory:

```powershell
node npm/stage.cjs C:\path\to\new-package-directory
npm pack C:\path\to\new-package-directory
```

After the package is published, `npx toksmart serve` (or `npx toksmart dashboard`) starts the local server and connects the browser visualizer at `https://toksmart.vercel.app`. Use `npx toksmart add ABSOLUTE_PATH` to index a repository, `npx toksmart projects` to inspect indexed repositories, and `npx toksmart --help` for other commands.

The dashboard includes a code map where you can preview what an assistant would receive for a task. `npx toksmart mcp` serves the compact tool catalog and compact replies by default; `--full-tools` and `--full-output` restore the longer forms. Published package versions may lag the repository.

For durable MCP setup, prefer installing a pinned package locally or globally: `npx` can remove its temporary package cache, which would invalidate a configured server path.
