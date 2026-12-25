import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";
import { forest, visibleForest } from "../client/task-tree/tree.ts";
import type { TaskAgentSnapshot } from "../client/task-tree/types.ts";

test("task-tree forest and visibleForest conform to Tree.tla", () => {
  let main = 0;
  let sub = 0;
  let run = 0;
  let proof = 0;
  let unread = false;
  const lines: string[] = [];

  const statusFor = (x: number): Pick<TaskAgentSnapshot, "status" | "attentionReason"> => ({
    status: (["idle", "running", "idle", "error"] as const)[x],
    attentionReason: x === 2 ? "permission" : null,
  });

  const rootRef = { kind: "agent" as const, key: "root", hostId: "local", id: "root" };
  const subRef = { kind: "agent" as const, key: "sub", hostId: "local", id: "sub" };

  function step(action?: string, value?: number): void {
    switch (action) {
      case "Turn":
        unread ||= main === 1 && value === 0;
        main = value ?? 0;
        break;
      case "Child":
        sub = value ?? 0;
        break;
      case "Bind":
        run = value ?? 0;
        break;
      case "Verify":
        proof = run;
        break;
      case "Drop":
        run = 0;
        break;
      case "Settle":
        main = 0;
        sub = 0;
        break;
      default:
        break;
    }

    const labels = {
      "task-tree.run": run ? String(run) : "",
      "task-tree.verified": String(proof),
    };
    const agents: TaskAgentSnapshot[] = [
      {
        ref: rootRef,
        ...statusFor(main),
        requiresAttention: unread,
        attentionReason: main === 2 ? "permission" : unread ? "finished" : null,
        labels,
      },
      {
        ref: subRef,
        parentAgent: rootRef,
        ...statusFor(sub),
      },
    ];
    const [root] = forest(agents);
    const [projected] = visibleForest(agents, null, a => a.ref === rootRef);
    assert.ok(root && projected);
    lines.push(
      JSON.stringify({
        ...(action ? { action } : {}),
        state: {
          main,
          sub,
          run,
          proof,
          unread,
          display: root.state,
          badge: Number(root.receipt ?? 0),
          filtered: Number(projected.receipt ?? 0),
        },
      }),
    );
  }

  step();
  step("Bind", 1);
  step("Turn", 1);
  step("Child", 1);
  step("Turn", 0);
  step("Child", 0);
  step("Verify");
  step("Turn", 1);
  step("Turn", 0);
  step("Bind", 2);
  step("Verify");
  step("Child", 1);
  step("Child", 3);
  step("Turn", 2);
  step("Settle");
  step("Drop");

  assert.equal(lines.length, 16);
  const tracePath = process.env.SPEC_GUARD_TRACE_PATH;
  if (tracePath) writeFileSync(tracePath, lines.join("\n") + "\n", "utf8");
});
