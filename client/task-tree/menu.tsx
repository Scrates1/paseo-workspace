import { useState, type ReactElement } from "react";
import { Pressable, Text, View } from "react-native";
import type { PluginHostProps } from "@getpaseo/plugin/client";
import { parsePlacementHost } from "./catalog.ts";
import type {
  TaskCatalogOptions,
  TaskDisplayItemKey,
  TaskFilterField,
  TaskGroupMode,
  TaskPreferenceState,
  TaskSelections,
  TaskTitleSource,
} from "./types.ts";

type Colors = PluginHostProps["theme"]["colors"];

const GROUP_OPTIONS: readonly (readonly [TaskGroupMode, string])[] = [
  ["status", "状态"],
  ["project", "项目"],
  ["host", "主机"],
];

const GROUP_LABELS: Readonly<Record<TaskGroupMode, string>> = {
  status: "状态",
  project: "项目",
  host: "主机",
};

const TITLE_OPTIONS: readonly (readonly [TaskTitleSource, string])[] = [
  ["title", "标题"],
  ["branch", "分支"],
];

const TITLE_LABELS: Readonly<Record<TaskTitleSource, string>> = {
  title: "标题",
  branch: "分支",
};

const DISPLAY_ITEMS: readonly (readonly [TaskDisplayItemKey, string])[] = [
  ["project", "项目"],
  ["host", "主机"],
  ["branch", "分支"],
  ["labels", "标签"],
  ["time", "时间"],
  ["diff", "变更"],
];

interface MenuEntryProps {
  readonly colors: Colors;
  readonly name: string;
  readonly onPress: () => void;
  readonly checked?: boolean;
  readonly detail?: string;
}

function MenuEntry({ colors: c, name, onPress, checked, detail = "" }: MenuEntryProps): ReactElement {
  return (
    <Pressable
      accessibilityLabel={name}
      accessibilityRole={checked === undefined ? "button" : "checkbox"}
      accessibilityState={checked === undefined ? {} : { checked }}
      onPress={onPress}
      style={({ pressed }) => ({
        backgroundColor: pressed ? c.surface2 : undefined,
        flexDirection: "row",
        alignItems: "center",
        borderRadius: 5,
        paddingHorizontal: 10,
        minHeight: 32,
      })}
    >
      <Text numberOfLines={1} style={{ flex: 1, minWidth: 0, fontSize: 13, color: c.foreground }}>
        {name}
      </Text>
      <Text numberOfLines={1} style={{ fontSize: 13, color: checked ? c.accent : c.foregroundMuted }}>
        {checked ? "✓" : detail}
      </Text>
    </Pressable>
  );
}

interface MenuFilterPageProps {
  readonly colors: Colors;
  readonly field: TaskFilterField;
  readonly choices: ReadonlyMap<string, string>;
  readonly machines: ReadonlyMap<string, string>;
  readonly selections: TaskSelections;
  readonly settings: TaskPreferenceState;
}

function MenuFilterPage(props: MenuFilterPageProps): ReactElement {
  const { colors, field, choices, machines, selections, settings } = props;
  const selected = selections[field];
  return (
    <>
      <MenuEntry
        key="all"
        colors={colors}
        name="全部"
        checked={selected.size === 0}
        onPress={() => settings.change(field, [])}
      />
      {[...choices].map(([key, label]) => {
        const hostId = field === "projectFilters" ? parsePlacementHost(key) : null;
        const name = field === "projectFilters"
          ? label + " · " + (hostId ? (machines.get(hostId) ?? "") : "")
          : label;
        return (
          <MenuEntry
            key={"key:" + key}
            colors={colors}
            name={name}
            checked={selected.has(key)}
            onPress={() => {
              const next = new Set(settings.over[field] ?? selected);
              if (next.has(key)) next.delete(key);
              else next.add(key);
              settings.change(field, [...next]);
            }}
          />
        );
      })}
    </>
  );
}

export interface TaskMenuProps {
  readonly c: Colors;
  readonly settings: TaskPreferenceState;
  readonly options: TaskCatalogOptions;
  readonly selections: TaskSelections;
}

export function Menu({ c, settings, options, selections }: TaskMenuProps): ReactElement {
  const [page, setPage] = useState("");
  const { prefs: p, change, note } = settings;
  const { machines, repos, tags } = options;
  const count = (field: TaskFilterField) => String(selections[field].size || "全部");
  const hasVisibleTags = tags.size > 1 || (!tags.has("") && tags.size > 0);

  return (
    <View
      style={{
        backgroundColor: c.surface1,
        borderWidth: 1,
        borderColor: c.border,
        borderRadius: 10,
        padding: 4,
      }}
    >
      {page ? <MenuEntry colors={c} name={"‹  " + page} onPress={() => setPage("")} /> : null}
      {page === "分组" ? (
        GROUP_OPTIONS.map(([key, name]) => (
          <MenuEntry
            key={name}
            colors={c}
            name={name}
            checked={p.groupMode === key}
            onPress={() => {
              change("groupMode", key);
              setPage("");
            }}
          />
        ))
      ) : page === "标题" ? (
        TITLE_OPTIONS.map(([key, name]) => (
          <MenuEntry
            key={name}
            colors={c}
            name={name}
            checked={p.title === key}
            onPress={() => {
              change("title", key);
              setPage("");
            }}
          />
        ))
      ) : page === "显示" ? (
        DISPLAY_ITEMS.map(([key, name]) => (
          <MenuEntry
            key={name}
            colors={c}
            name={name}
            checked={p[key]}
            onPress={() => change(key, !p[key])}
          />
        ))
      ) : page === "主机" ? (
        <MenuFilterPage colors={c} field="hostFilters" choices={machines} machines={machines} selections={selections} settings={settings} />
      ) : page === "项目" ? (
        <MenuFilterPage colors={c} field="projectFilters" choices={repos} machines={machines} selections={selections} settings={settings} />
      ) : page === "筛选标签" ? (
        <MenuFilterPage colors={c} field="labelFilters" choices={tags} machines={machines} selections={selections} settings={settings} />
      ) : (
        <>
          <MenuEntry colors={c} name="分组" detail={GROUP_LABELS[p.groupMode] + "  ›"} onPress={() => setPage("分组")} />
          <MenuEntry colors={c} name="标题" detail={TITLE_LABELS[p.title] + "  ›"} onPress={() => setPage("标题")} />
          <MenuEntry colors={c} name="显示" detail="  ›" onPress={() => setPage("显示")} />
          <View style={{ height: 1, backgroundColor: c.border, margin: 5 }} />
          <MenuEntry colors={c} name="主机" detail={count("hostFilters") + "  ›"} onPress={() => setPage("主机")} />
          <MenuEntry colors={c} name="项目" detail={count("projectFilters") + "  ›"} onPress={() => setPage("项目")} />
          <MenuEntry
            colors={c}
            name="显示后台工作区"
            checked={p.showBackground}
            onPress={() => change("showBackground", !p.showBackground)}
          />
          {hasVisibleTags ? (
            <MenuEntry colors={c} name="筛选标签" detail={count("labelFilters") + "  ›"} onPress={() => setPage("筛选标签")} />
          ) : null}
          <View style={{ height: 1, backgroundColor: c.border, margin: 5 }} />
          <MenuEntry colors={c} name="恢复跟随" onPress={() => change()} />
          <Text style={{ color: c.foregroundMuted, fontSize: 11, padding: 9 }}>{note}</Text>
        </>
      )}
    </View>
  );
}
