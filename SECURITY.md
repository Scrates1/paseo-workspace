# Security Policy

## Reporting a Vulnerability

Please report security vulnerabilities privately through GitHub Private Vulnerability Reporting rather than opening a public issue:

- **Private Advisory**: https://github.com/Scrates1/paseo-workspace/security/advisories/new

Include reproduction steps, affected version/commit SHA, and expected vs. actual behavior (especially for path-containment, symlink handling, remote-create protocol validation, Git argument handling, or destructive lifecycle operations).

## Trust Boundaries & Security Invariants

**Paseo Workspace** (`paseo-workspace`) operates on local developer directories, Git repositories/worktrees, and Paseo Daemons (`>=0.20.2`). Its core safety boundaries are enforced inside the zero-dependency kernel (`shared/try-core/guards.ts`, `shared/try-core/posix-path.ts`, `shared/try-core/remote-protocol.ts`, `shared/try-core/remote-ack-passthrough.ts`, and `shared/try-core/session-graph.ts`):

1. **POSIX & Windows-Drive Path Containment Sandbox (`shared/try-core/posix-path.ts`, `shared/try-core/guards.ts`, `shared/try-core/lifecycle-service.ts`)**:
   - `rename`, `trash`, and `hard_delete` require a direct-child non-symlink directory under `triesRoot`, `codeRoot`, or `extraCodeRoots`, rejecting traversal (`..`), control chars, filesystem roots, and symlink leaves.
   - `graduate` requires a direct-child non-symlink source directory strictly under `triesRoot` and an unoccupied direct-child destination strictly under `codeRoot` on the same filesystem device.
   - `unlink_alias` verifies `lstat(location).isSymbolicLink()` under `triesRoot` and unlinks only the symlink entry itself.
2. **Remote Create Protocol & Verified Upstream Ack Guard (`shared/try-core/remote-protocol.ts`, `shared/try-core/remote-ack-passthrough.ts`, `server/remote-create-hook.ts`)**:
   - Remote creations never attach an initial `agent` in `workspaces.create`, strictly validate sentinel paths, nonces, idempotency keys, and `hosts.list().self.serverId`, and verify the returned workspace ack before navigation or separate agent spawn.
   - Defense-in-depth upstream ack passthrough returns `undefined` only when `isVerifiedUpstreamRemoteCreateAck` proves `agent === undefined`, `source.kind === "directory"`, non-sentinel normalized `source.path === ack.targetPath`, and full v1 ack schema compliance.
3. **Worktree, Active-Session & Filter Privacy Protection (`shared/try-core/session-graph.ts`, `client/task-tree/tree.ts`)**:
   - Paseo-managed worktrees are never stowed, graduated, renamed, or deleted (`ERR_MANAGED_WORKTREE`).
   - Incomplete preflight host observations fail closed (`ERR_OBSERVATION_INCOMPLETE`).
   - Filtered Task Tree descendants veto premature `done` / receipt verification without leaking hidden titles, counts, or disclosure expanders.
4. **Recoverable-First Cleanup**:
   - Background discovery (`SweeperScheduler`) is strictly read-only (`dryRun: true`).
   - Explicit two-phase `stow` archives eligible idle workspaces first, re-observes the host, and only unregisters empty projects without touching files on disk.

## Scope & Out-of-Scope Environment

- This plugin assumes a trusted Paseo Daemon (`>=0.20.2`) and local user filesystem permissions.
- Do not commit secrets, tokens, private keys, personal home paths, or private network addresses into the repository (`scripts/check_privacy.py` enforces this in CI).
