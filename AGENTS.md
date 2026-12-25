# AGENTS.md — Engineering & AI-Agent Contract (`paseo-workspace`)

This repository implements **Paseo Workspace** (plugin ID `paseo-workspace`), a zero-lockfile Paseo `>=0.20.2` plugin unifying the **Try** instant fuzzy project launcher (`tries` → `graduate` → `stow`, multi-device remote create) and the parent-child **Task Tree** sidebar view backed by a clean-room TypeScript kernel.

## 1. Clean-Room Unidirectional Layer DAG

All production code MUST strictly preserve this dependency direction (enforced by `code-health.json` and `tests/core-purity.test.ts`):

```text
shared/try-core/** (pure zero-dep TypeScript kernel)
        │
        ▼
shared/*.ts (Zod RPC & Paseo settings contracts)
        │
   ┌────┴────┐
   ▼         ▼
server/**   client/** (DOM/WebStorage/keydown isolated strictly to client/web.ts)
index.server.ts   index.client.tsx
```

- **`shared/try-core/**`**: Zero external dependencies — NO `node:*`, NO bare Node builtins (`fs`, `path`, `os`, etc.), NO `react`, NO `react-native`, NO `zod`, NO `@getpaseo/**`, NO `require()`, NO `/// <reference>`. All I/O flows through explicit ports (`FilesystemPort`, `GitPort`, `WorkspaceHostPort`). Keep every file `< 900` lines.
- **`shared/*.ts`**: Runtime-agnostic schemas and RPC/settings contracts only; NEVER import `server/**`, `client/**`, `index.server.ts`, `index.client.tsx`, or `node:*`. Preserve `try.*` RPC names, `id: "try"` settings schema, and frozen cross-host remote-create wire protocol constants (`paseo-try.remoteCreate`, `/__paseo_try_remote_create__`, `paseo-try:v1:`, `paseo-try:wt:v1:`, `[paseo-try:ERR_*]`, `~/.paseo-try-trash`, `task-tree.run`, `task-tree.verified`).
- **`client/**` & `index.client.tsx`**: Paseo Client SDK / React Native UI only; NEVER import `server/**`, `index.server.ts`, or `node:*`. Keep client bundles free of `Intl` assumptions (Hermes compatibility).
  - **`client/web.ts` isolation**: ALL `window`, `document`, `localStorage`, and capture-phase web `keydown` listeners MUST live exclusively in `client/web.ts`, gated strictly by explicit `platform === "web"` parameters. Never import `Platform` from `react-native` or read `Platform.OS`, and never emit raw lowercase HTML JSX tags or `className`/`onClick` attributes.
- **`server/**` & `index.server.ts`**: Node.js, Git, and Paseo Daemon host adapters; NEVER import `client/**`, `index.client.tsx`, `react`, or `react-native`. Pending journal uses `"paseo-workspace-remote-pending.json"`.
- **Plugin ID**: `paseo-plugin.json` declares `"id": "paseo-workspace"` and `"requirements": { "paseo": ">=0.20.2" }`. During cutover, disable/remove legacy `paseo-try` and `paseo-task-tree` on the same daemon (the validated upstream ack passthrough guard is defense-in-depth only).

## 2. Repository Hygiene & Anti-Reward-Hacking Rules

- **Zero in-repo dependencies or cache artifacts**: NEVER run `npm install`, NEVER create `node_modules/`, `.cache/`, or `package-lock.json` inside the repository root (`tests/core-purity.test.ts` and `tests/plugin-compiler.test.ts` hard-enforce this). Keep `package.json` `"type": "module"`, `"engines": { "node": ">=22.15.0" }`, and `"scripts": { "test": "node --experimental-strip-types --test tests/*.test.ts" }`.
- **Refactor cleanly — never bypass gates**:
  - NEVER weaken or bypass `code-health.json` budgets using `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `biome-ignore`, empty `catch {}` blocks, statement cramming onto single lines, or raising ratchet watermarks.
  - Maintain `explicitAny = 0` across all production and test TypeScript code and zero unused imports across production TypeScript files (`tests/repo-hygiene.test.ts`).
- **Privacy & path hygiene**:
  - NEVER embed absolute developer home paths (`$HOME` / `~` or relative paths only) or RFC 1918 private IPv4 addresses.
- **Zero bytecode pollution**: Always invoke Python scripts with `python3 -B` so `__pycache__/` and `.pyc` files are never written.

## 3. Mandatory Local Verification Commands

Run every check from the repository root before committing or opening a PR:

```bash
export PATH="$HOME/.local/share/paseo-runtime/node/bin:$PATH"

# 1. Privacy, secrets, private IPs & path hygiene
python3 -B scripts/check_privacy.py --repo . --include-untracked

# 2. Architectural layer DAG, complexity budgets, DOM/Platform.OS isolation & ratchet
python3 -B scripts/check_code_health.py verify --repo . --config code-health.json

# 3. CI workflow supply-chain security (40-char SHAs, persist-credentials, permissions, timeouts)
python3 -B scripts/sync_branch_rules.py audit --repo .

# 4. Full unit + UI + real Paseo 0.20.2 compiler test suite
REQUIRE_PASEO_COMPILER=1 npm test

# 5. Strict static typecheck (Node --experimental-strip-types does NOT typecheck!)
node "${PASEO_RUNTIME_APP:-$HOME/.local/share/paseo-runtime/app}/node_modules/typescript/bin/tsc" -p tsconfig.json --noEmit

# 6. Executable TLA+ formal verification (RemoteTryProtocol + Grouping + Tree + 12 mutations + 3 traces)
python3 -B "$HOME/.paseo/skills/formal-spec-guard/scripts/spec_guard.py" verify --repo .

# 7. Clean working tree check (including ignored files)
git status --porcelain --ignored
```

## 4. PR-First & Branch-Ruleset Discipline

- Develop on feature/chore branches and merge via Pull Request targeting `main`.
- Never force-push (`git push --force`) or delete `main`.
- Every PR must pass all required CI status checks on both Linux and Windows before merge.
- All third-party GitHub Actions in `.github/workflows/*.yml` must remain pinned to 40-char lowercase hex commit SHAs with `persist-credentials: false`, least-privilege `permissions: contents: read`, and explicit `timeout-minutes`.
