import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
  useHosts,
  type PluginOpenScreenInput,
  type PluginSidebarViewProps,
} from "@getpaseo/plugin/client";
import { useText } from "./i18n.ts";
import { QuickDrawer } from "./quick-drawer.tsx";
import { catalog, projection } from "./task-tree/catalog.ts";
import { Menu } from "./task-tree/menu.tsx";
import { usePreferences, useSharedKeys } from "./task-tree/preferences.ts";
import { buildTaskGroups } from "./task-tree/row-model.ts";
import { TaskGroupList } from "./task-tree/task-group-list.tsx";
import { visibleForest } from "./task-tree/tree.ts";
import { useSidebarCollections } from "./task-tree/use-collections.tsx";

export interface WorkspaceSidebarProps extends PluginSidebarViewProps {
  readonly openScreen: (input: PluginOpenScreenInput) => void;
}

function toggleKey(set: (fn: (prev: Set<string>) => Set<string>) => void, key: string): void {
  set(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
}

export function WorkspaceSidebar(view: WorkspaceSidebarProps) {
  const { t } = useText();
  const hosts = useHosts();
  const { projects, spaces, sessions, agents } = useSidebarCollections();
  const settings = usePreferences(view.layout?.platform);
  const p = settings.prefs;
  const options = catalog(hosts, projects.data.values(), spaces.data, agents);
  const shared = useSharedKeys(hosts, options.repos, settings.nativeProjects);
  const { describe, selections } = projection(options, spaces.data, p, shared);

  const [menu, setMenu] = useState(false);
  const [workspaceMode, setWorkspaceMode] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [openKeys, setOpenKeys] = useState<Set<string>>(() => new Set());
  const [foldedKeys, setFoldedKeys] = useState<Set<string>>(() => new Set());

  const c = view.theme.colors;
  const activeAgentKey = view.active.agent?.key;
  const entries = workspaceMode
    ? [...spaces.data.values()].filter(w => describe(w).visible)
    : visibleForest(agents, activeAgentKey, a => describe(a).visible);
  const groups = buildTaskGroups({ workspaceMode, entries, agents, prefs: p, describe });
  const other = workspaceMode ? "任务树" : "工作区";

  function openTryScreen(): void {
    view.dismiss?.();
    setQuickOpen(false);
    view.openScreen({ screenId: "try" });
  }

  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      {sessions.subscriptions}
      {spaces.subscriptions}
      {projects.subscriptions}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 10,
          gap: 8,
          borderBottomWidth: 1,
          borderBottomColor: c.border,
        }}
      >
        <Text
          numberOfLines={1}
          style={{ flex: 1, fontSize: 14, fontWeight: "600", color: c.foreground }}
        >
          {workspaceMode ? "工作区" : "任务树"}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={other}
          onPress={() => {
            setWorkspaceMode(!workspaceMode);
            setMenu(false);
          }}
        >
          <Text style={{ fontSize: 12, color: c.foregroundMuted, paddingVertical: 10 }}>{other}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("quick")}
          accessibilityState={{ expanded: quickOpen }}
          onPress={() => {
            setQuickOpen(prev => !prev);
            setMenu(false);
          }}
        >
          <Text style={{ fontSize: 12, color: quickOpen ? c.accent : c.foregroundMuted, paddingVertical: 10 }}>
            {t("quick")}
          </Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Try" onPress={openTryScreen}>
          <Text style={{ fontSize: 12, color: c.foregroundMuted, paddingVertical: 10 }}>Try</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="显示偏好"
          accessibilityState={{ expanded: menu }}
          onPress={() => setMenu(!menu)}
        >
          <Text style={{ fontSize: 12, color: menu ? c.accent : c.foreground, paddingVertical: 10 }}>
            显示偏好 {menu ? "⌃" : "⌄"}
          </Text>
        </Pressable>
      </View>
      {quickOpen ? (
        <QuickDrawer
          theme={view.theme}
          layout={view.layout}
          rawHosts={hosts}
          dismiss={view.dismiss}
          onClose={() => setQuickOpen(false)}
          openScreen={view.openScreen}
        />
      ) : null}
      <ScrollView
        key={String(menu) + String(workspaceMode)}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 5 }}
      >
        {menu ? (
          <Menu c={c} settings={settings} options={options} selections={selections} />
        ) : groups.length > 0 ? (
          <TaskGroupList
            groups={groups}
            workspaceMode={workspaceMode}
            prefs={p}
            foldedKeys={foldedKeys}
            openKeys={openKeys}
            activeAgentKey={activeAgentKey}
            activeWorkspaceKey={view.active.workspace?.key}
            colors={c}
            describe={describe}
            onToggleFold={key => toggleKey(setFoldedKeys, key)}
            onToggleExpand={key => toggleKey(setOpenKeys, key)}
            onOpenWorkspace={ref => view.navigation.openWorkspace(ref)}
            onOpenAgent={ref => view.navigation.openAgent(ref)}
          />
        ) : (
          <Text style={{ color: c.foregroundMuted, padding: 10, fontSize: 12 }}>
            {shared === null
              ? "正在匹配项目…"
              : "暂无可见" + (workspaceMode ? "工作区" : "会话")}
          </Text>
        )}
      </ScrollView>
    </View>
  );
}
