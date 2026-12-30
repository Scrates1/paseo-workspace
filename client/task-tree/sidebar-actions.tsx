import { useLayoutEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { usePaseo, type PluginHostSummary } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/ui";
import { FixedIcon, useSubmission, type Colors } from "../controls.tsx";
import { useText, type Translate } from "../i18n.ts";
import { buildArchivePlan, executeArchivePlan, inspectWorkspaces, toggleWorkspacePin, type ArchivePlan } from "./archive.ts";
import type { TaskGroupEntry, TaskWorkspaceSnapshot } from "./types.ts";
import type { TopicInput } from "./topic.ts";

interface Confirmation {
  readonly key: string;
  readonly plan: ArchivePlan;
  readonly items: readonly TaskGroupEntry[];
}

function planError(plan: ArchivePlan) {
  if (plan.offlineHostIds.length) return "archiveOffline";
  if (plan.blockedWorkspaces.length) return "archiveBlocked";
  if (!plan.totalSteps) return "archiveChanged";
}

function successText(plan: ArchivePlan, kept: number, t: Translate): string {
  const count = plan.topics.reduce((n, group) => n + group.workspaceSteps.length, 0);
  if (!count) return t("archivedTopic");
  const text = count === 1 ? t("archivedOne") : t("archivedWorkspaces").replace("{n}", String(count));
  return kept ? text + t("archiveKept").replace("{n}", String(kept)) : text;
}

export function useSidebarActions(input: TopicInput, hosts: readonly PluginHostSummary[], onComplete?: (success: boolean) => void) {
  const paseo = usePaseo();
  const toast = useToast();
  const { t } = useText();
  const { busy, submit, isSubmitting } = useSubmission();
  const [pending, setPending] = useState<Confirmation | null>(null);
  const [archiving, setArchiving] = useState("");
  const [progress, setProgress] = useState("");
  const onlineHostIds = new Set(hosts.filter(h => h.status === "online").map(h => h.serverId));
  const latest = useRef({ input, onlineHostIds });
  useLayoutEffect(() => { latest.current = { input, onlineHostIds }; }, [input, onlineHostIds]);
  const revision = useRef(0);
  function cancel() {
    revision.current++;
    setPending(null);
  }

  function pin(w: TaskWorkspaceSnapshot) {
    if (isSubmitting()) return;
    cancel();
    if (!onlineHostIds.has(w.ref.hostId)) return toast.error(t("remoteOffline"));
    return submit(async () => {
      await toggleWorkspacePin(paseo, w.ref, !w.pinnedAt);
    });
  }

  function archive(key: string, items: readonly TaskGroupEntry[], choice?: "all" | "clean") {
    if (isSubmitting()) return;
    function planFor(entries: readonly TaskGroupEntry[], dirtyWorkspaceKeys?: ReadonlySet<string>) {
      const current = latest.current;
      const snapshot = { ...current.input, onlineHostIds: current.onlineHostIds, dirtyWorkspaceKeys };
      return items[0]?.topic
        ? buildArchivePlan({ ...snapshot, topics: entries.map(item => item.topic!) })
        : buildArchivePlan({ ...snapshot, workspaceRefs: entries.map(item => item.workspace!.ref) });
    }
    const initial = planFor(items);
    cancel();
    const error = planError(initial);
    if (error) return toast.error(t(error));
    if (choice && (pending?.key !== key || pending.plan.fingerprint !== initial.fingerprint)) {
      return toast.error(t("archiveChanged"));
    }
    const request = revision.current;
    setArchiving(key);
    setProgress("0/" + initial.totalSteps);
    return submit(async mounted => {
      try {
        const dirty = await inspectWorkspaces(paseo, initial).catch(() => null);
        if (!mounted() || request !== revision.current) return;
        if (!dirty) return toast.error(t("archiveCheckFailed"));
        const current = planFor(items);
        if (JSON.stringify(current) !== JSON.stringify(initial)) return toast.error(t("archiveChanged"));
        let plan = dirty.size ? planFor(items, dirty) : current;
        if (choice && JSON.stringify(plan) !== JSON.stringify(pending?.plan)) return toast.error(t("archiveChanged"));
        const skipDirty = key === "clean" && !choice && dirty.size > 0;
        if (choice === "clean" || skipDirty) {
          const risky = new Set(plan.riskyTopicKeys);
          const remaining = items.filter(item => !risky.has(item.key));
          if (skipDirty) toast.show(t("archiveSkipped"));
          if (!remaining.length) return;
          plan = planFor(remaining, dirty);
          if (planError(plan) || plan.runningCount || plan.dirtyWorkspaces.length) return toast.error(t("archiveChanged"));
          setProgress("0/" + plan.totalSteps);
        } else if (!choice && (plan.runningCount || plan.dirtyWorkspaces.length)) {
          setPending({ key, plan, items });
          return;
        }
        const result = await executeArchivePlan(paseo, plan, (done, total) => {
          if (mounted()) setProgress(done + "/" + total);
        });
        if (!mounted()) return;
        const success = !result.failed.length && result.completed === plan.totalSteps;
        if (success) toast.show(successText(plan, result.keptDirectories, t), { variant: "success" });
        else toast.error(t("archiveFailed"));
        if (result.completed) onComplete?.(success);
      } finally {
        if (mounted()) setArchiving("");
      }
    });
  }
  return { busy, archiving, pending, cancel, pin, archive, progress, onlineHostIds };
}

export type SidebarActions = ReturnType<typeof useSidebarActions>;

function RiskButton({ c, label, variant, onPress }: {
  c: Colors; label: string; variant: "clean" | "all" | "cancel"; onPress(): void;
}) {
  const danger = variant === "all";
  const primary = variant === "clean";
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
      style={{
        backgroundColor: c.surface2, borderRadius: 6, paddingVertical: 7, paddingHorizontal: 8,
        borderWidth: 1, borderColor: danger ? c.statusDanger : primary ? c.accent : c.border, maxWidth: "100%",
      }}>
      <Text style={{ fontSize: 12, color: c.foreground, fontWeight: danger || primary ? "600" : "normal" }}>
        {label}
      </Text>
    </Pressable>
  );
}

export function ArchiveNotice({ c, actions, target, items, batch }: {
  c: Colors; actions: SidebarActions; target: string; items: readonly TaskGroupEntry[]; batch?: boolean;
}) {
  const { t } = useText();
  const { pending } = actions;
  if (!pending || pending.key !== target) return null;
  const { plan } = pending;
  const count = pending.items.length;
  const clean = count - plan.riskyTopicKeys.length;
  const message = [
    plan.runningCount && t("archiveRunning").replace("{n}", String(plan.runningCount)),
    plan.dirtyWorkspaces.length && t("archiveDirty").replace("{n}", String(plan.dirtyWorkspaces.length)),
    t(plan.hasWorktreeTarget ? "archiveRemoves" : "archiveCloses"),
  ].filter(Boolean).join(" · ");
  return (
    <View accessibilityRole="alert" style={{
      marginVertical: 4, padding: 8, gap: 8, borderRadius: 7,
      backgroundColor: c.surface1, borderColor: c.statusWarning, borderWidth: 1,
    }}>
      <View style={{ flexDirection: "row", gap: 6 }}>
        <FixedIcon name="TriangleAlert" size={15} color={c.foreground} />
        <Text style={{ flex: 1, minWidth: 0, color: c.foreground, fontSize: 12, lineHeight: 18 }}>{message}</Text>
      </View>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
        {batch && clean > 0 ? <RiskButton c={c} variant="clean" label={t("archiveClean") + " (" + clean + ")"}
          onPress={() => actions.archive(target, items, "clean")} /> : null}
        <RiskButton c={c} variant="all" label={t("archiveAll") + (batch ? " (" + count + ")" : "")}
          onPress={() => actions.archive(target, items, "all")} />
        <RiskButton c={c} variant="cancel" label={t("cancel")} onPress={actions.cancel} />
      </View>
    </View>
  );
}
