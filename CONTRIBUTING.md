# Contributing to Paseo Workspace (`paseo-workspace`)

Thank you for contributing to **Paseo Workspace** (`paseo-workspace`). This repository ships as a dependency-free Paseo `>=0.20.2` plugin checkout with a clean-room `shared/try-core/` engine — please do **not** run `npm install` inside the repository root (no `node_modules/`, `.cache/`, or `package-lock.json` should exist in the repo).

## Prerequisites

- **Node.js `>=22.15.0`** (uses built-in `node --experimental-strip-types --test` and `node:module` `registerHooks`)
- **Python `3.8+`** (stdlib only; runs with `python3 -B`)
- **TypeScript `5.8+`** (provided by your Paseo runtime or installed into a temporary directory outside the checkout)
- **Paseo `>=0.20.2` runtime (`@getpaseo/cli`)** for full dual-surface plugin compiler verification

## Local Verification Commands

### Linux / macOS (POSIX Shell)

```bash
export PATH="$HOME/.local/share/paseo-runtime/node/bin:$PATH"

# Privacy & path hygiene
python3 -B scripts/check_privacy.py --repo . --include-untracked

# Architectural layer DAG & code-health ratchet
python3 -B scripts/check_code_health.py verify --repo . --config code-health.json

# CI supply-chain & governance audit
python3 -B scripts/sync_branch_rules.py audit --repo .

# Full test suite + real Paseo 0.20.2 compiler
REQUIRE_PASEO_COMPILER=1 npm test

# Strict TypeScript typecheck (uses Paseo runtime's bundled tsc; zero repo node_modules)
node "${PASEO_RUNTIME_APP:-$HOME/.local/share/paseo-runtime/app}/node_modules/typescript/bin/tsc" -p tsconfig.json --noEmit
```

If you do not have a local Paseo runtime installed, you can install `typescript` into a temporary directory outside the repo to run `tsc`:

```bash
TS_TMP="$(mktemp -d)"
printf '{"private":true}\n' > "$TS_TMP/package.json"
npm install --prefix "$TS_TMP" --no-save --no-package-lock --no-audit --no-fund typescript@5.8.3
node "$TS_TMP/node_modules/typescript/bin/tsc" -p tsconfig.json --noEmit
rm -rf "$TS_TMP"
```

### Windows (PowerShell 7 / `pwsh`)

```powershell
python -B scripts/check_privacy.py --repo . --include-untracked
python -B scripts/check_code_health.py verify --repo . --config code-health.json
python -B scripts/sync_branch_rules.py audit --repo .

$tsTools = Join-Path $env:TEMP "paseo-workspace-ts-tools"
New-Item -ItemType Directory -Force -Path $tsTools | Out-Null
Set-Content -Path (Join-Path $tsTools "package.json") -Value '{"private":true}' -Encoding utf8
npm install --prefix $tsTools --no-save --no-package-lock --no-audit --no-fund typescript@5.8.3
node "$tsTools/node_modules/typescript/bin/tsc" -p tsconfig.json --noEmit
Remove-Item -Recurse -Force $tsTools
```

## Required CI Status Checks

Pull requests targeting `main` must pass all three required GitHub Actions checks:

1. `Hygiene, Code Health & Typecheck (Ubuntu)`
2. `Hygiene, Code Health & Typecheck (Windows)`
3. `Runtime & Paseo Compiler Suite (Ubuntu)`

## Pull Request Checklist

- Keep `shared/try-core/` 100% pure (zero Node builtins, zero React, zero Zod, zero `@getpaseo/*`).
- Keep all DOM / `localStorage` / `window` / `document` / capture-phase `keydown` interactions exclusively inside `client/web.ts` gated by explicit `platform === "web"`. Never use `Platform.OS` or raw HTML JSX tags.
- Never introduce `node_modules/`, `.cache/`, `package-lock.json`, absolute developer paths, or RFC 1918 private IP addresses.
- Keep `git status --porcelain --ignored` clean after running all checks.
- See [AGENTS.md](AGENTS.md) for full architectural invariants and code-health rules.
