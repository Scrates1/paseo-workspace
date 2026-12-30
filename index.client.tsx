import type {
  PluginClientContext,
  PluginOpenScreenInput,
  PluginSidebarViewProps,
} from "@getpaseo/plugin/client";
import { bindClientLocale, errorText, messages, resolveMessage } from "./client/i18n.ts";
import { BoardScreen } from "./client/board-screen.tsx";
import { TopicProgressPill } from "./client/topic-pill.tsx";
import { SettingsScreen } from "./client/settings-screen.tsx";
import { SidebarHeader } from "./client/sidebar-header.tsx";
import { TryScreen } from "./client/try-screen.tsx";
import { WorkspaceSidebar } from "./client/workspace-sidebar.tsx";
import { tryCleanupRpc } from "./shared/contracts.ts";

let nonceSeq = 0;
const nextNonce = () => `${Date.now()}:${++nonceSeq}`;

export default function contribute(client: PluginClientContext) {
  const unbindLocale = bindClientLocale(client.i18n);
  const m = messages.message;
  const openScreen = (input: PluginOpenScreenInput) => client.openScreen(input);
  const BoundWorkspaceSidebar = (props: PluginSidebarViewProps) => (
    <WorkspaceSidebar {...props} openScreen={openScreen} />
  );

  const cleanups: (() => void | Promise<void>)[] = [unbindLocale];
  async function dispose(rollback = false) {
    const errors: unknown[] = [];
    while (cleanups.length) {
      try {
        const pending = cleanups.pop()!();
        if (pending) await pending;
      } catch (error) {
        errors.push(error);
      }
    }
    if (!rollback && errors.length) throw errors[0];
  }
  try {
    cleanups.push(client.addScreen({ id: "try", title: m("title"), Component: TryScreen }));
    cleanups.push(client.addScreen({ id: "board", title: m("boardTitle"), Component: BoardScreen }));
    cleanups.push(client.addComposerPillItem({ id: "topic-progress", title: m("topicProgress"), Component: TopicProgressPill }));
    cleanups.push(client.addSidebarHeaderItem({ id: "launcher", title: m("title"), Component: SidebarHeader }));
    cleanups.push(client.addSidebarView({ id: "paseo-workspace", title: m("workspace"), Component: BoundWorkspaceSidebar }));
    cleanups.push(client.addSettingsScreen({ id: "settings", title: m("settings"), icon: "Settings", Component: SettingsScreen }));
    cleanups.push(client.addCommandCenterItem({
      id: "open",
      context: "global",
      title: m("search"),
      icon: "Zap",
      onSelect: ctx => ctx.openScreen({ screenId: "try" }),
    }));
    cleanups.push(client.addCommandCenterItem({
      id: "board",
      context: "global",
      title: m("boardTitle"),
      icon: "LayoutDashboard",
      onSelect: ctx => ctx.openScreen({ screenId: "board" }),
    }));
    cleanups.push(client.addCommandCenterItem({
      id: "graduate",
      context: "workspace",
      title: m("graduate"),
      icon: "GraduationCap",
      onSelect: ctx => ctx.openScreen({
        screenId: "try",
        params: { graduatePath: ctx.workspace.directory, commandNonce: nextNonce() },
      }),
    }));
    cleanups.push(client.addCommandCenterItem({
      id: "stow",
      context: "workspace",
      title: m("stow"),
      icon: "Archive",
      onSelect: async ctx => {
        const res = await ctx.rpc(tryCleanupRpc, { targetPaths: [ctx.workspace.directory], mode: "stow" });
        if (res.blocked.length) {
          throw new Error(res.blocked.map(b => errorText(b.code, k => resolveMessage(client.i18n, k))).join("\n"));
        }
      },
    }));
    cleanups.push(client.addSlashCommand({
      name: "try",
      context: "workspace",
      description: m("search"),
      argumentHint: m("search"),
      onSubmit: (ctx: Pick<PluginClientContext, "openScreen"> & { args: string; workspace?: { hostId?: string; ref?: { hostId?: string } } }) => {
        const hostId = ctx.workspace?.hostId ?? ctx.workspace?.ref?.hostId ?? "";
        return ctx.openScreen({
          screenId: "try",
          params: { q: ctx.args, queryNonce: nextNonce(), hostId },
        });
      },
    }));
  } catch (error) {
    void dispose(true);
    throw error;
  }
  return () => dispose();
}
