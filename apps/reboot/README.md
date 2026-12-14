# apps/reboot — Phase 2.3 design reboot prototypes

These are three independent design directions for the Tengvori site and app, built as working local prototypes. They are **not** part of the product build:
- not in the npm workspaces;
- never deployed;
- served only on 127.0.0.1.

| Path | What |
|---|---|
| `src/a/` | Direction A — Evidence in Motion (dark, cinematic) |
| `src/b/` | Direction B — Interactive Product (light workbench, dark theme) |
| `src/c/` | Direction C — Editorial and Premium (paper, serif, seal) |
| `src/hub/` | Comparison page (original / overnight / A / B / C) |
| `src/shared/` | Data, router, report state, hooks, the mark (shared behaviour, not presentation) |
| `scripts/data.mjs` | Builds `src/shared/data.json` from the engine's synthetic runs and the plan catalog |
| `scripts/{shoot,frames,capture-all,record,perf,qa,axe-settled}.mjs` | Screenshots, recordings, lab performance, responsive / a11y / cross-browser QA |
| `serve.mjs` | Local preview server (127.0.0.1, brotli/gzip, PID file) |

```sh
npm install                  # inside apps/reboot only
npm run build                # data → type-check → vite build into dist/
node serve.mjs               # http://127.0.0.1:4317/
```

The scripts are run from the repository root, with the preview running. Some use the root's `playwright` and `axe-core`.

Every sample result is synthetic: Example Dental is a fictional app, and its runs live in `apps/site/src/examples/`.
