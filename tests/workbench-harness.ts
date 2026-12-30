import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { RenderedNode } from "./in-memory-react.ts";
import type { TaskAgentSnapshot, TaskWorkspaceSnapshot } from "../client/task-tree/types.ts";
import { runtimeApp } from "./setup.ts";

const { loadEsbuild } = await import(
  join(runtimeApp, "node_modules/@getpaseo/server/dist/server/server/plugins/compiler-esbuild.js"),
);
const esbuild = loadEsbuild();

export function registerWorkbenchHost(modules: Record<string, Record<string, unknown>>) {
  Object.assign(globalThis, { workbenchTestModules: modules });

  registerHooks({
    resolve(specifier, context, next) {
      const store = (globalThis as unknown as { workbenchTestModules: Record<string, Record<string, unknown>> }).workbenchTestModules;
      if (store[specifier]) {
        const code = Object.keys(store[specifier])
          .map(k => `export const ${k} = globalThis.workbenchTestModules[${JSON.stringify(specifier)}].${k};`)
          .join("\n");
        return { url: "data:text/javascript," + encodeURIComponent(code), shortCircuit: true };
      }
      return next(specifier, context);
    },
    load(url, context, next) {
      if (!url.endsWith(".tsx")) return next(url, context);
      const result = esbuild.transformSync(readFileSync(fileURLToPath(url), "utf8"), {
        loader: "tsx",
        jsx: "automatic",
        format: "esm",
      });
      return { format: "module", source: result.code, shortCircuit: true };
    },
  });
}

export const THEME = {
  colors: {
    surface0: "#111",
    surface1: "#222",
    surface2: "#333",
    border: "#444",
    foreground: "#eee",
    foregroundMuted: "#aaa",
    accent: "#96c",
    accentForeground: "#fff",
    statusSuccess: "#0a0",
    statusWarning: "#fa0",
    statusDanger: "#f00",
  },
};

export function space(id: string, overrides: Partial<TaskWorkspaceSnapshot> = {}): TaskWorkspaceSnapshot {
  const hostId = overrides.hostId ?? "HostA";
  return {
    ref: { kind: "workspace", id, hostId, key: JSON.stringify([hostId, id]) },
    name: id, kind: "worktree", indicator: "done", ...overrides,
  };
}

export function session(id: string, w: TaskWorkspaceSnapshot, overrides: Partial<TaskAgentSnapshot> = {}): TaskAgentSnapshot {
  const hostId = w.ref.hostId;
  return {
    ref: { kind: "agent", id, hostId, key: JSON.stringify([hostId, id]) },
    workspace: w.ref, title: id, status: "idle", ...overrides,
  };
}

export function assertFixedIcons(root: RenderedNode) {
  const icons = root.findAllByType("Icon");
  assert.ok(icons.length > 0);
  for (const icon of icons) {
    const { size, color, name } = icon.props;
    assert.ok(typeof size === "number" && size > 0);
    assert.equal(typeof color, "string");
    assert.equal(icon.parent?.type, "View");
    assert.deepEqual(icon.parent.props.style, {
      width: size, height: size, alignItems: "center", justifyContent: "center", flexShrink: 0,
    }, String(name));
  }
}
