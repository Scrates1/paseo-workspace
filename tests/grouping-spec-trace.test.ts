import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";
import { sidebarStatus } from "../client/task-tree/status.ts";
import { visibleForest } from "../client/task-tree/tree.ts";
import type { TaskAgentSnapshot, TaskWorkspaceSnapshot } from "../client/task-tree/types.ts";

test("task-tree sidebarStatus and visibleForest conform to Grouping.tla", () => {
  const rootRef = { kind: "agent" as const, key: "main", hostId: "local", id: "main" };
  const childRef = { kind: "agent" as const, key: "child", hostId: "remote", id: "child" };
  const homeWsRef = { kind: "workspace" as const, key: "home", hostId: "local", id: "home" };
  const otherWsRef = { kind: "workspace" as const, key: "other", hostId: "remote", id: "other" };

  const input = {
    workspace: "done",
    main: "done",
    child: "done",
    hidden: false,
    pinned: false,
  };
  const lines: string[] = [];

  function signal(value: string): Pick<TaskAgentSnapshot, "status" | "attentionReason" | "requiresAttention"> {
    switch (value) {
      case "needs_input":
        return { status: "idle", attentionReason: "permission" };
      case "failed":
        return { status: "error", attentionReason: "error", requiresAttention: true };
      case "attention":
        return { status: "idle", attentionReason: "finished", requiresAttention: true };
      case "done":
        return { status: "idle" };
      default:
        return { status: value };
    }
  }

  function step(action?: string, patch?: Partial<typeof input>): void {
    if (patch) Object.assign(input, patch);
    const w: TaskWorkspaceSnapshot = {
      ref: homeWsRef,
      status: "failed",
      indicator: input.workspace,
      pinnedAt: input.pinned ? "2026-12-15T00:00:00Z" : null,
    };
    const agents: TaskAgentSnapshot[] = [
      {
        ref: rootRef,
        workspace: homeWsRef,
        ...signal(input.main),
        labels: { "task-tree.run": "A", "task-tree.verified": "A" },
      },
      {
        ref: childRef,
        parentAgent: rootRef,
        workspace: otherWsRef,
        ...signal(input.child),
      },
    ];
    const [tree] = visibleForest(agents, null, a => !input.hidden || a.ref === rootRef);
    assert.ok(tree);
    const { bucket, group } = sidebarStatus(w, tree);
    lines.push(
      JSON.stringify({
        ...(action ? { action } : {}),
        state: {
          ...input,
          bucket,
          taskGroup: group,
          spaceGroup: sidebarStatus(w).group,
          verified: Boolean(tree.receipt),
        },
      }),
    );
  }

  step();
  step("Child", { child: "initializing" });
  step("Filter", { hidden: true });
  step("Child", { child: "running" });
  step("Parent", { main: "attention" });
  step("Pin", { pinned: true });
  step("Workspace", { workspace: "failed" });
  step("Child", { child: "needs_input" });
  step("Filter", { hidden: false });
  step("Pin", { pinned: false });
  step("Child", { child: "running" });
  step("Workspace", { workspace: "attention" });
  step("Workspace", { workspace: "done" });
  step("Child", { child: "failed" });
  step("Child", { child: "done" });
  step("Parent", { main: "done" });

  assert.equal(lines.length, 16);
  const tracePath = process.env.SPEC_GUARD_TRACE_PATH;
  if (tracePath) writeFileSync(tracePath, lines.join("\n") + "\n", "utf8");
});
