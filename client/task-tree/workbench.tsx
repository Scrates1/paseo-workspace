import { openExternalUrl } from "@getpaseo/plugin/client";
import { useText, type Translate } from "../i18n.ts";
import { joinParts, statusLabel } from "./row-model.ts";
import { agentBucket } from "./status.ts";
import { buildTopicIndex, disambiguateTitles, type TopicNode } from "./topic.ts";
import type { TaskAgentSnapshot, TaskBucket, TaskWorkspaceSnapshot } from "./types.ts";
import { useSidebarCollections } from "./use-collections.tsx";

export function useWorkbench() {
  const { t } = useText();
  const { sessions, projects, spaces, allAgents } = useSidebarCollections();
  const input = { spaces: spaces.data, allAgents };
  const index = buildTopicIndex(input);
  const titles = disambiguateTitles(index.topics.map(topic => {
    const { key, id, workspace, title, provider } = topicEntry(topic);
    return { key, id, workspace, title, provider: provider || t("unnamed") };
  }));
  const subscriptions = <>{sessions.subscriptions}{spaces.subscriptions}{projects.subscriptions}</>;
  return { input, index, titles, subscriptions, projects: projects.data };
}

function target(a: TaskAgentSnapshot | null, w: TaskWorkspaceSnapshot | null, bucket: TaskBucket) {
  const ref = a?.ref ?? w!.ref;
  return {
    key: ref.kind + ":" + ref.key, id: ref.id, hostId: a?.hostId ?? ref.hostId,
    workspaceId: a?.workspace?.id ?? w?.ref.id ?? "", agentId: a?.ref.id,
    workspace: w, title: a ? a.title : w?.title ?? w?.name, provider: a?.provider, bucket,
  };
}

export function topicEntry(topic: TopicNode) {
  return {
    ...target(topic.rootAgent, topic.rootWorkspace, topic.bucket),
    key: topic.key, topic, isPinned: topic.isPinned,
  };
}

function* descendants(topic: TopicNode) {
  const stack = [...topic.children].reverse();
  while (stack.length) {
    const node = stack.pop()!;
    yield node;
    for (let i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]!);
  }
}

export function topicChildren(topic: TopicNode, data: ReturnType<typeof useWorkbench>, t: Translate) {
  const targets = [];
  for (const node of descendants(topic)) {
    const w = node.agent.workspace && data.input.spaces.get(node.agent.workspace.key);
    targets.push(target(node.agent, w ?? null, agentBucket(node.agent, true)));
  }
  for (const w of topic.derivedWorkspaces) {
    targets.push(target(null, w, data.index.workspaceBuckets.get(w.ref.key)!));
  }
  const names = disambiguateTitles(targets.map(item => ({ ...item, provider: item.provider || t("unnamed") })));
  return targets.map(item => ({ ...item, name: names.get(item.key)! }));
}

export type TopicTarget = ReturnType<typeof target>;

function segment(value: string) {
  return value === "." || value === ".." ? "%2E".repeat(value.length) : encodeURIComponent(value);
}

export async function openTarget(item: TopicTarget) {
  const path = item.agentId ? "agent/" : "workspace/";
  return openExternalUrl("paseo://h/" + segment(item.hostId) + "/" + path + segment(item.id));
}

export function topicStatus(topic: TopicNode, t: Translate) {
  if (topic.receipt) return "✓ " + t("verified");
  if (topic.bucket === "running" && topic.busyCount && topic.totalSubtasks) {
    return topic.busyCount + "/" + (topic.totalSubtasks + 1) + " " + t("inProgress");
  }
  if (topic.isEmptyWorktree && topic.bucket === "done") return t("emptyWorktree");
  return statusLabel(topic.bucket, t);
}

export function topicSummary(topic: TopicNode, t: Translate) {
  let done = 0;
  for (const node of descendants(topic)) {
    if (agentBucket(node.agent, true) === "done") done++;
  }
  const progress = topic.totalSubtasks ? done + "/" + topic.totalSubtasks : "0";
  return joinParts(topicStatus(topic, t), t("subtasks") + " " + progress,
    t("worktrees") + " " + topic.derivedWorktreeCount,
    topic.hasDirtyDiff && "+" + topic.additions + " −" + topic.deletions, topic.receipt);
}
