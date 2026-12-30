/**
 * Minimal ambient declarations for the Node built-ins used by the test suite.
 * The repository intentionally ships without node_modules (no @types/node),
 * so `tsc --noEmit` relies on these narrow shims. Production core code never
 * imports any of these modules (enforced by tests/core-purity.test.ts).
 */

declare module "node:test" {
  type TestFn = (t: unknown) => void | Promise<void>;
  export function test(name: string, fn: TestFn): Promise<void>;
  export function describe(name: string, fn: () => void | Promise<void>): Promise<void>;
  export function it(name: string, fn: TestFn): Promise<void>;
  export default test;
}

declare module "node:assert/strict" {
  interface StrictAssert {
    (value: unknown, message?: string): asserts value;
    ok(value: unknown, message?: string): asserts value;
    equal<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    notEqual(actual: unknown, expected: unknown, message?: string): void;
    deepEqual<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    notDeepEqual(actual: unknown, expected: unknown, message?: string): void;
    match(value: string, pattern: RegExp, message?: string): void;
    doesNotMatch(value: string, pattern: RegExp, message?: string): void;
    throws(fn: () => unknown, expected?: unknown, message?: string): void;
    rejects(promiseOrFn: Promise<unknown> | (() => Promise<unknown>), expected?: unknown, message?: string): Promise<void>;
    fail(message?: string): never;
  }
  const assert: StrictAssert;
  export default assert;
}

declare module "node:fs" {
  interface Dirent {
    name: string;
    isDirectory(): boolean;
    isFile(): boolean;
    isSymbolicLink(): boolean;
  }
  export function readFileSync(path: string, encoding: "utf8"): string;
  export function writeFileSync(path: string, data: string, encoding: "utf8"): void;
  export function readdirSync(path: string, options: { withFileTypes: true }): Dirent[];
  export function existsSync(path: string): boolean;
}

declare module "node:fs/promises" {
  export function mkdtemp(prefix: string): Promise<string>;
  export function rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>;
  export function writeFile(path: string, data: string, encoding?: "utf8"): Promise<void>;
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<string | undefined>;
}

declare module "node:path" {
  export function join(...parts: string[]): string;
  export function relative(from: string, to: string): string;
  export function dirname(path: string): string;
  export const sep: string;
}

declare module "node:os" {
  export function tmpdir(): string;
  export function homedir(): string;
}

declare module "node:url" {
  export function fileURLToPath(url: string): string;
}

declare module "node:module" {
  export function createRequire(filename: string): (specifier: string) => unknown;
  export const builtinModules: readonly string[];
  export function isBuiltin(moduleName: string): boolean;
}

declare module "node:child_process" {
  export function execFileSync(
    file: string,
    args: readonly string[],
    options: { cwd?: string; encoding: "utf8"; stdio?: readonly ("ignore" | "pipe")[] },
  ): string;
}

declare const process: { env: Record<string, string | undefined>; cwd(): string };
declare function setInterval(callback: () => void, ms: number): { unref(): void };
declare function clearInterval(timer: ReturnType<typeof setInterval>): void;

declare module "node:fs/promises" {
  interface Stats { isDirectory(): boolean; isSymbolicLink(): boolean; isFile(): boolean; dev: number; mtimeMs: number; ctimeMs: number }
  export function lstat(path: string): Promise<Stats>;
  export const stat: typeof lstat;
  export function readdir(path: string): Promise<string[]>;
  export function readFile(path: string, encoding: "utf8"): Promise<string>;
  export function realpath(path: string): Promise<string>;
  export function rename(from: string, to: string): Promise<void>;
  export function utimes(path: string, atime: number, mtime: number): Promise<void>;
  export const lutimes: typeof utimes;
  export function symlink(target: string, link: string): Promise<void>;
  export function unlink(path: string): Promise<void>;
  export function rmdir(path: string): Promise<void>;
  export function cp(from: string, to: string, options: { recursive: boolean }): Promise<void>;
}
declare module "node:child_process" {
  export function execFile(file: string, args: string[], options: {
    timeout: number; encoding: "utf8"; env: Record<string, string | undefined>; signal?: AbortSignal;
  }, callback: (err: Error | null, stdout: string) => void): void;
}
declare module "node:path" { export function basename(path: string): string }
declare module "node:url" { export function pathToFileURL(path: string): URL }
declare module "node:module" {
  interface ResolveContext { parentURL?: string }
  type Resolve = (specifier: string, context: ResolveContext) => { url: string };
  export function registerHooks(hooks: { resolve(specifier: string, context: ResolveContext, next: Resolve): ReturnType<Resolve> }): void;
}

declare module "zod" {
  export interface Schema<T> {
    parse(input: unknown): T;
    optional(): Schema<T | undefined>;
    nullable(): Schema<T | null>;
    default(value: T): Schema<Exclude<T, undefined>>;
  }
  interface Sized<T> extends Schema<T> { min(n: number): Sized<T>; max(n: number): Sized<T> }
  interface Numeric extends Sized<number> { int(): Numeric }
  type Value<S> = S extends Schema<infer T> ? T : never;
  type Obj<S> = { [K in keyof S as undefined extends Value<S[K]> ? never : K]: Value<S[K]> }
    & { [K in keyof S as undefined extends Value<S[K]> ? K : never]?: Value<S[K]> };
  export const z: {
    string(): Sized<string>; boolean(): Schema<boolean>; number(): Numeric;
    enum<const T extends string>(values: T[]): Schema<T>;
    literal<const T extends string | boolean>(value: T): Schema<T>;
    object<S extends Record<string, Schema<unknown>>>(shape: S): Schema<Obj<S>>;
    array<T>(element: Schema<T>): Schema<T[]>;
    union<const S extends readonly Schema<unknown>[]>(schemas: S): Schema<Value<S[number]>>;
    discriminatedUnion<const S extends readonly Schema<unknown>[]>(key: string, schemas: S): Schema<Value<S[number]>>;
  };
}
declare module "@getpaseo/plugin" {
  import type { Schema } from "zod";
  export interface Definition<S> { id: string; scope: "host"; version: number; schema: Schema<S> }
  export interface Contract<I, O> { name: string; input: Schema<I>; output: Schema<O> }
  export function defineRpc<I, O>(contract: Contract<I, O>): Contract<I, O>;
  export function defineSettings<S>(settings: Definition<S>): Definition<S>;
}
declare module "@getpaseo/plugin/server" {
  import type { Contract, Definition } from "@getpaseo/plugin";
  type Core = import("../shared/try-core/types.ts").LiveWorkspaceSummary;
  type Agent = import("../shared/try-core/types.ts").LiveAgentSummary;
  interface Workspace {
    id: string; projectId: string; projectRootPath: string; workspaceDirectory: string; name: string; title?: string | null;
    workspaceKind: Core["kind"]; status: Core["status"]; background?: boolean; worktreeSlug?: string;
    gitRuntime?: { currentBranch?: string | null; isPaseoOwnedWorktree?: boolean } | null;
    pinnedAt?: string | null; archivingAt: string | null; activityAt: string | null;
    createdAt?: string; lastUserMessageAt?: string | null; statusEnteredAt: string | null;
    diffStat?: Core["diffStat"]; scripts: { lifecycle: "running" | "stopped" }[];
    metadata?: Record<string, unknown> | null;
  }
  interface ListOpts { includeBackground?: boolean; page?: { limit: number; cursor?: string } }
  interface Page<T> { entries: T[]; pageInfo: { hasMore: boolean; nextCursor: string | null } }
  interface AgentConfig { provider: string; modeId?: string; thinkingOptionId?: string }
  interface WorkspaceCreateSource {
    kind: "directory";
    path: string;
    projectId?: string;
  }
  interface WorktreeCreateSource {
    kind: "worktree";
    cwd?: string;
    projectId?: string;
    action?: "branch-off" | "checkout";
    branchName?: string;
    worktreeSlug?: string;
  }
  interface WorkspaceHandle {
    id: string;
    projectId: string | null;
    directory?: string | null;
    name?: string | null;
    metadata?: Record<string, unknown> | null;
    refresh(): Promise<Workspace | null>;
    setTitle(title: string): Promise<unknown>;
    agents: { create(input: { config: AgentConfig; prompt?: string }): Promise<{ id: string }> };
  }
  interface HostApi {
    projects: { list(): Promise<{ projects: { projectId: string; projectRootPath: string; projectDisplayName: string;
      projectKind: "git" | "non_git" | "directory" }[] }> };
    workspaces: {
      list(options: ListOpts): Promise<Page<Workspace>>;
      open(input: { cwd: string }): Promise<WorkspaceHandle>;
      create?(input: {
        source: WorkspaceCreateSource | WorktreeCreateSource;
        idempotencyKey?: string;
        title?: string;
        metadata?: Record<string, unknown>;
      }): Promise<WorkspaceHandle>;
      archive(id: string): Promise<{ archivedAt: string | null; error: string | null }>;
    };
    agents: { list(options: ListOpts): Promise<Page<{ agent: { id: string; cwd: string; workspaceId?: string;
      status: Agent["status"]; attentionReason?: Agent["attentionReason"]; requiresAttention?: boolean;
      pendingPermissions: unknown[]; updatedAt: string; createdAt: string } }>> };
    terminals: { list(input: { workspaceId: string }): Promise<{ entries: unknown[] }> };
    config: { get(): Promise<{ config: { agentProfiles?: (AgentConfig & { id: string; model?: string })[] } }> };
    providers: { snapshot(): Promise<{ entries: { status: string; enabled: boolean; provider: string;
      models?: { id: string; isSelectable?: boolean }[] }[] }> };
    hosts: { list(): Promise<{ self?: { serverId: string; label?: string } | null }> };
  }
  export interface PaseoClientApi extends HostApi {
    workspaces: HostApi["workspaces"] & {
      ref(id: string): {
        refresh?(): Promise<{ gitRuntime?: { isDirty?: boolean | null } | null } | null>;
        archive(requestId?: string): Promise<{
          requestId?: string; workspaceId: string; archivedAt: string | null; error: string | null;
          removedDirectory?: boolean; directoryLeftBehind?: unknown;
        }>;
        setPinned(pinned: boolean): Promise<{ pinnedAt: string | null }>;
      };
    };
    agents: HostApi["agents"] & {
      ref(id: string): {
        archive(): Promise<{ archivedAt: string }>;
      };
    };
  }
  export interface PluginHandlerContext {
    paseo: HostApi;
  }
  export interface PluginHookContext extends PluginHandlerContext { signal: AbortSignal }
  export interface PluginServerContext {
    registerSettings<S>(def: Definition<S>): { read(): Promise<{ status: "ready"; values: S } | { status: "invalid"; error: string }> };
    handle<I, O>(contract: Contract<I, O>, handler: (input: I, ctx: PluginHandlerContext) => Promise<O>): void;
    addHook(name: "workspace.create.before" | "workspace.create.after" | "agent.create.before" | "agent.open.before",
      handler: (payload: unknown, ctx: PluginHandlerContext & { signal: AbortSignal }) => Promise<unknown>): () => void;
  }
}

declare module "node:test" {
  export function test(name: string, options: {skip: boolean | string}, fn: () => Promise<void>): Promise<void>;
}
declare module "node:fs/promises" {
  export function cp(from: string, to: string, options: {recursive: boolean; filter(path: string): boolean}): Promise<void>;
}

declare module "react" {
  export type ReactElement = import("react/jsx-runtime").JSX.Element;
  export type SetState<T> = (next: T | ((previous: T) => T)) => void;
  export function useState<T>(initial: T | (() => T)): [T, SetState<T>];
  export function useReducer<S>(reducer: (state: S) => S, initial: S): [S, () => void];
  export function useReducer<S, A>(reducer: (state: S, action: A) => S, initial: S): [S, (action: A) => void];
  export function useEffect(effect: () => void | (() => void), dependencies?: readonly unknown[]): void;
  export function useLayoutEffect(effect: () => void | (() => void), dependencies?: readonly unknown[]): void;
  export function useRef<T>(initial: T): { current: T };
}
declare module "node:vm" {
  export interface Context { [key: string]: unknown }
  export function createContext<T extends object>(sandbox?: T): T & Context;
  export function runInContext(code: string, context: Context): unknown;
  export function runInNewContext(code: string, sandbox?: object): unknown;
}
declare module "react/jsx-runtime" {
  export namespace JSX {
    interface Element {}
    interface IntrinsicAttributes {key?: string | number}
    interface ElementChildrenAttribute {children: unknown}
  }
}
declare module "react-native" {
  type PressableState = { readonly pressed: boolean };
  type Props = {
    children?: unknown;
    style?: object | ((state: PressableState) => object);
    contentContainerStyle?: object;
    selectable?: boolean;
    numberOfLines?: number;
    ellipsizeMode?: "head" | "middle" | "tail" | "clip";
    accessibilityRole?: string;
    accessibilityLabel?: string;
    onLayout?(e: {nativeEvent: {layout: {y: number}}}): void;
    accessibilityState?: object;
    disabled?: boolean;
    onPress?(): void;
    onHoverIn?(): void;
    onHoverOut?(): void;
    onPointerEnter?(): void;
    onPointerLeave?(): void;
    hitSlop?: number | { top?: number; bottom?: number; left?: number; right?: number };
    testID?: string;
  };
  export function Text(props: Props): import("react/jsx-runtime").JSX.Element;
  export const View: typeof Text, Pressable: typeof Text;
  export interface TextInput { focus(): void }
  export interface ScrollView {scrollTo(options: {y: number; animated: boolean}): void}
  export function ScrollView(props: Props): import("react/jsx-runtime").JSX.Element;
}
declare module "@getpaseo/plugin/client" {
  import type { Contract, Definition } from "@getpaseo/plugin";
  import type { PaseoClientApi } from "@getpaseo/plugin/server";
  export type { PaseoClientApi };
  interface EntityRef<Kind extends string> {
    readonly kind?: Kind;
    readonly key: string;
    readonly hostId: string;
    readonly id: string;
  }
  export interface WorkspaceRef extends EntityRef<"workspace"> {}
  export interface AgentRef extends EntityRef<"agent"> {}
  export interface ProjectRef extends EntityRef<"project"> {}
  export interface TerminalRef extends EntityRef<"terminal"> {}
  export interface PluginPaseoApi extends PaseoClientApi {
    workspaces: Omit<PaseoClientApi["workspaces"], "ref"> & {
      ref(workspace: string | WorkspaceRef): ReturnType<PaseoClientApi["workspaces"]["ref"]>;
    };
    agents: Omit<PaseoClientApi["agents"], "ref"> & {
      ref(agent: string | AgentRef): ReturnType<PaseoClientApi["agents"]["ref"]>;
    };
  }
  export function openExternalUrl(url: string): Promise<void>;
  export type PluginPanelTargetParams = Readonly<Record<string, string | number | undefined>>;
  export interface PluginPanelTarget { panelId: string; params?: PluginPanelTargetParams }
  export type PluginTabPlacement =
    | { type: "focused" } | { type: "pane"; paneId: string } | { type: "beside" }
    | { type: "split"; paneId: string; side: "left" | "right" | "top" | "bottom"; size?: number }
    | { type: "explorer" };
  export interface PluginOpenTabOptions {
    placement?: PluginTabPlacement;
    intent?: "reveal" | "background" | "new";
  }
  export interface PluginPane {
    readonly id: string;
    readonly kind: "main" | "explorer";
    readonly tabIds: readonly string[];
    readonly activeTabId: string | null;
  }
  export type PluginPanelLocation = "workspace" | "explorer";
  export interface PluginLayoutTab {
    readonly id: string;
    readonly paneId: string | null;
    readonly panelId: string;
    readonly params: PluginPanelTargetParams;
    readonly locations: readonly PluginPanelLocation[];
    readonly title: string;
    readonly modified: boolean;
  }
  export interface PluginWorkspaceLayoutState {
    readonly panes: readonly PluginPane[];
    readonly tabs: readonly PluginLayoutTab[];
    readonly focusedPaneId: string | null;
    readonly focusedTabId: string | null;
    readonly explorer: { readonly visible: boolean };
  }
  export interface PluginTabLocation { readonly tabId: string; readonly paneId: string | null }
  export interface PluginWorkspaceLayoutEvent { type: "changed" }
  export interface PluginWorkspaceLayout {
    readonly workspaceId: string;
    open(target: PluginPanelTarget, options?: PluginOpenTabOptions): PluginTabLocation;
    focus(tabId: string): void;
    close(tabId: string): void;
    move(tabId: string, placement: PluginTabPlacement): PluginTabLocation;
    closePane(paneId: string): void;
    readonly explorer: { show(): void; hide(): void; toggle(): void };
    get(): PluginWorkspaceLayoutState;
    subscribe(listener: (event: PluginWorkspaceLayoutEvent) => void): () => void;
  }
  export function useWorkspaceLayout(workspaceId: string): PluginWorkspaceLayout;
  export function useWorkspaceLayout<T>(workspaceId: string, selector: (state: PluginWorkspaceLayoutState) => T): T;
  export function usePaseo(): PluginPaseoApi;
  export function useAgent(ref: string | AgentRef): import("../client/task-tree/types.ts").TaskAgentSnapshot | null;
  export function useWorkspace(ref: string | WorkspaceRef): import("../client/task-tree/types.ts").TaskWorkspaceSnapshot | null;
  export function useProject(ref: ProjectRef): import("../client/task-tree/types.ts").TaskProjectSnapshot | null;
  export function useAgents(query?: { orderBy?: string }): readonly AgentRef[];
  export function useWorkspaces(query?: { orderBy?: string }): readonly WorkspaceRef[];
  export function useProjects(query?: { orderBy?: string }): readonly ProjectRef[];
  export interface PluginHostSummary {
    readonly serverId: string;
    readonly label: string;
    readonly status: "idle" | "connecting" | "online" | "offline" | "error";
  }
  export function useHosts(): readonly PluginHostSummary[];
  export function getPaseoClient(serverId: string): PaseoClientApi;
  export function useRpc<I,O>(contract: Contract<I,O>): (input: I) => Promise<O>;
  export function useSettings<S>(definition: Definition<S>): (
    { status: "ready"; values: S; revision: string } | { status: "loading" } | { status: "error" | "invalid"; error: string }
  ) & { saving: boolean; saveError: string | null; save(values: S, revision: string): Promise<boolean> };
  export type PluginText = object | string;
  export interface Messages<K extends string> {resources: {en: Record<K,string>}; message(key: K): PluginText}
  export function defineTranslations<K extends string>(def: {resources: {en: Record<K,string>; "zh-CN": Record<K,string>}}): Messages<K>;
  export function useTranslation<K extends string>(messages: Messages<K>): {t(key: K): string; locale: string};
  export interface PluginHostProps {
    host: {id: string; label: string}; layout: {compact: boolean; platform: "web" | "android" | "ios"};
    theme: {colors: Record<"foreground" | "foregroundMuted" | "border" | "accent" | "accentForeground" | "surface0" | "surface1" | "surface2" | "statusWarning" | "statusDanger" | "statusSuccess", string>};
  }
  export interface PluginSurfaceProps extends PluginHostProps {
    navigation?: {
      supportsFocusHost?: boolean;
      openWorkspace(input: {workspaceId: string; serverId?: string; focusHost?: boolean}): void;
      openAgent(input: {agentId: string; serverId?: string; focusHost?: boolean}): void;
    }
  }
  export type PluginScreenParams = Record<string, string>;
  export interface PluginOpenScreenInput { screenId: string; params?: PluginScreenParams }
  interface Location {screenId: string; params?: PluginScreenParams}
  export interface PluginScreenProps extends PluginSurfaceProps { params: PluginScreenParams; openScreen(input: PluginOpenScreenInput): void }
  export interface PluginPopoverProps extends PluginHostProps {close(): void; openScreen(input: Location): void}
  export interface PluginComposerPillPopoverProps extends PluginPopoverProps {
    workspaceId: string;
    agentId: string;
  }
  export interface PluginComposerPillItemProps extends PluginHostProps {
    workspaceId: string;
    agentId: string;
    openScreen(input: PluginOpenScreenInput): void;
    openPopover(Content: Component<PluginComposerPillPopoverProps>): void;
  }
  export interface PluginSidebarItemProps extends PluginHostProps {
    currentScreen: Location | null; openScreen(input: Location): void; openPopover(component: Component<PluginPopoverProps>): void
  }
  export interface PluginSidebarViewProps extends Pick<PluginHostProps, "theme" | "layout"> {
    active: { workspace: WorkspaceRef | null; agent: AgentRef | null };
    navigation: {
      openWorkspace(ref: WorkspaceRef): void;
      openAgent(ref: AgentRef): void;
      openTerminal?(ref: TerminalRef): void;
      openProject?(ref: ProjectRef): void;
    };
    dismiss(): void;
  }
  type Component<P> = (props: P) => unknown;
  type Cleanup = () => void | Promise<void>;
  interface CommandContext {rpc<I,O>(contract: Contract<I,O>, input: I): Promise<O>; openScreen(input: Location): void}
  interface WorkspaceContext extends CommandContext { workspace: {directory: string; hostId?: string; ref?: {hostId?: string}} }
  interface Item<P> {id: string; title: PluginText; Component: Component<P>}
  export interface PluginClientContext extends CommandContext {
    i18n: { readonly locale: string; t<K extends string>(messages: Messages<K>, key: K): string };
    addScreen(item: Item<PluginScreenProps>): Cleanup;
    addComposerPillItem(item: Item<PluginComposerPillItemProps>): Cleanup;
    addSidebarView(item: Item<PluginSidebarViewProps>): Cleanup;
    addSidebarHeaderItem(item: Item<PluginSidebarItemProps>): Cleanup;
    addSettingsScreen(item: Item<PluginSurfaceProps> & {icon: string}): Cleanup;
    addCommandCenterItem(item: {id: string; title: PluginText; icon: string} & (
      {context: "global"; onSelect(ctx: CommandContext): void} | {context: "workspace"; onSelect(ctx: WorkspaceContext): void}
    )): Cleanup;
    addSlashCommand(item: {name: string; context: "workspace" | "agent"; description: PluginText; argumentHint: PluginText;
      onSubmit(ctx: WorkspaceContext & {args: string}): void}): Cleanup;
  }
}
declare module "@getpaseo/plugin/client/ui" {
  type Element = import("react/jsx-runtime").JSX.Element;
  type Box = {children?: unknown};
  export type StyleProp<T> = T | readonly StyleProp<T>[] | null | undefined | false;
  type Dimension = number | `${number}%` | "auto";
  export interface ViewStyle {
    flex?: number; flexGrow?: number; flexShrink?: number; flexBasis?: Dimension; flexDirection?: "row" | "column";
    flexWrap?: "wrap" | "nowrap"; alignItems?: "flex-start" | "flex-end" | "center" | "stretch"; gap?: number;
    width?: Dimension; height?: Dimension; minHeight?: Dimension; maxHeight?: Dimension;
    minWidth?: Dimension; maxWidth?: Dimension;
    justifyContent?: "flex-start" | "flex-end" | "center" | "space-between" | "space-around" | "space-evenly";
    alignSelf?: "auto" | "flex-start" | "flex-end" | "center" | "stretch" | "baseline";
    position?: "relative" | "absolute" | "static";
    top?: Dimension; bottom?: Dimension; left?: Dimension; right?: Dimension; opacity?: number;
    padding?: number; paddingHorizontal?: number; paddingVertical?: number; margin?: number;
    paddingTop?: Dimension; paddingBottom?: Dimension; paddingLeft?: Dimension; paddingRight?: Dimension;
    marginTop?: Dimension; marginBottom?: Dimension; marginLeft?: Dimension; marginRight?: Dimension;
    marginHorizontal?: Dimension; marginVertical?: Dimension;
    borderTopWidth?: number; borderBottomWidth?: number; borderLeftWidth?: number; borderRightWidth?: number;
    borderTopColor?: string; borderBottomColor?: string; borderLeftColor?: string; borderRightColor?: string;
    outlineWidth?: number; outlineColor?: string;
    backgroundColor?: string; borderColor?: string; borderWidth?: number; borderRadius?: number;
  }
  export interface TextStyle extends ViewStyle {
    color?: string; fontSize?: number; lineHeight?: number; fontWeight?: "normal" | "bold" | "500" | "600";
  }
  export function ScrollView(props: Box & {ref?: {current: import("react-native").ScrollView | null}; style?: StyleProp<ViewStyle>;
    keyboardShouldPersistTaps?: "always" | "never" | "handled" | boolean; contentContainerStyle?: StyleProp<ViewStyle>}): Element;
  export function TextInput(props: {autoFocus?: boolean; accessibilityLabel?: string; placeholder?: string; placeholderTextColor?: string;
    ref?: {current: import("react-native").TextInput | null}; style?: StyleProp<TextStyle>; value: string; onChangeText(text: string): void;
    blurOnSubmit?: boolean; submitBehavior?: "submit" | "blurAndSubmit" | "newline"; returnKeyType?: "done" | "go" | "next" | "search" | "send";
    onSubmitEditing?(e: {nativeEvent: {text: string}}): void;
    onKeyPress?(e: {nativeEvent: {key: string}; preventDefault(): void}): void}): Element;
  export function Modal(props: Box & {title: string; open: boolean; onOpenChange(value: boolean): void}): Element;
  export namespace Modal {
    function Content(props: Box & {
      style?: StyleProp<ViewStyle>; contentContainerStyle?: StyleProp<ViewStyle>; scrollable?: boolean;
    }): Element;
  }
  export type ToastVariant = "default" | "info" | "success" | "warning" | "error";
  export interface ToastOptions { variant?: ToastVariant; durationMs?: number }
  export interface ToastApi {
    show(message: string, options?: ToastOptions): void;
    error(message: string): void;
  }
  export function useToast(): ToastApi;
  export type IconProps = {size?: number; color?: string} & (
    {name: string; icon?: never} | {icon: unknown; name?: never}
  );
  export function Icon(props: IconProps): Element;
  export function ComposerPill(props: {
    icon: string; label: string; title?: string; disabled?: boolean; onPress(): void | Promise<void>;
  }): Element;
  export function SidebarRow(props: {id?: string; icon: string; label: string; active: boolean; onPress(): void; trailing?: unknown}): Element;
  export function SettingsSection(props: Box & {title: string}): Element;
  export function SettingsRow(props: Box & {label: string}): Element;
  export function SettingsCard(props: Box): Element;
  export function SettingsInput(props: {label: string; initialValue: string; onChangeText(text: string): void}): Element;
  export function SettingsSwitch(props: {label: string; value: boolean; onValueChange(value: boolean): void}): Element;
  export function SettingsSelect<T extends string>(props: {label: string; value: T; options: readonly {value: T; label: string}[]; onValueChange(value: T): void}): Element;
  export function SettingsAction(props: {label: string; hint?: string; actionLabel: string; disabled?: boolean; error?: string | null; onPress(): void}): Element;
}
declare module "node:module" {
  type LoadResult = {format: string; source: unknown; shortCircuit?: boolean};
  type Load = (url: string, context: object) => LoadResult;
  export function registerHooks(hooks: {
    resolve(specifier: string, context: ResolveContext, next: Resolve): {url: string; shortCircuit?: boolean};
    load(url: string, context: object, next: Load): LoadResult;
  }): void;
}
