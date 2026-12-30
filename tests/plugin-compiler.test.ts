import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { mkdtemp, cp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { createContext, runInContext, type Context } from "node:vm";
import { createInMemoryReact, type HostProps } from "./in-memory-react.ts";

const REPO_ROOT = process.cwd();
const app = process.env.PASEO_RUNTIME_APP ?? join(homedir(), ".local/share/paseo-runtime/app");
const compiler = join(app, "node_modules/@getpaseo/server/dist/server/server/plugins");
const entry = join(compiler, "compiler.js");

const ALLOWED_EXTERNAL_SPECIFIERS = new Set([
  "react",
  "react/jsx-runtime",
  "react-native",
  "zod",
  "@getpaseo/plugin",
  "@getpaseo/plugin/client",
  "@getpaseo/plugin/client/ui",
]);

interface RegisteredSlot {
  id?: string;
  name?: string;
  context?: string;
  title?: unknown;
  description?: unknown;
  argumentHint?: unknown;
  Component?: (props: Record<string, unknown>) => unknown;
  onSelect?(ctx: object): Promise<void>;
}

async function createSmokeHostStubs(
  translations: Record<string, unknown>,
  runtime: { resolve(text: unknown, locale?: string): string },
  onRpcCall: () => void,
  getLocale = () => "en",
) {
  const { space, session, THEME } = await import("./workbench-harness.ts");
  const workspace = space("main", { hostId: "host-a" });
  const root = session("Parent task", workspace);
  const child = session("Nested task", workspace, { parentAgent: root.ref, status: "running" });
  const harness = createInMemoryReact();
  const sdkStub = {
    ...translations,
    useTranslation: (messages: { message(key: string): unknown }) => ({
      locale: getLocale(),
      t: (key: string) => runtime.resolve(messages.message(key), getLocale()),
    }),
    useHosts: () => [{ serverId: "host-a", label: "Local", status: "online" }],
    useProjects: () => [],
    useWorkspaces: () => [workspace.ref],
    useAgents: () => [root.ref, child.ref],
    useProject: () => null,
    useWorkspace: () => workspace,
    useAgent: (ref: { key: string }) => [root, child].find(a => a.ref.key === ref.key),
    useWorkspaceLayout: () => ({ open() {} }),
    openExternalUrl: async () => {},
    usePaseo: () => ({ hosts: { list: onRpcCall } }),
    getPaseoClient: onRpcCall,
    useSettings: () => ({ status: "loading", saving: false, saveError: null, save: async () => false }),
    useRpc: () => {
      onRpcCall();
      throw new Error("unexpected RPC during smoke mount");
    },
  };
  const Modal = Object.assign((p: HostProps) => harness.jsxRuntime.jsx("Modal", p), { Content: "Modal.Content" });
  const modules: Record<string, unknown> = {
    "@getpaseo/plugin/client": sdkStub,
    react: harness.react,
    "react/jsx-runtime": harness.jsxRuntime,
    "react-native": { View: "View", Text: "Text", Pressable: "Pressable", ScrollView: "ScrollView" },
    "@getpaseo/plugin/client/ui": {
      Modal, ScrollView: "ScrollView", TextInput: "TextInput", Icon: "Icon", ComposerPill: "ComposerPill",
      SidebarRow: "SidebarRow", useToast: () => ({ show() {}, error: assert.fail }),
    },
  };
  return { harness, modules, theme: THEME };
}

async function assertSmokeWorkbench(
  host: Awaited<ReturnType<typeof createSmokeHostStubs>>, slots: ReadonlyMap<string, RegisteredSlot>,
) {
  const { harness, theme } = host;
  const screens: unknown[] = [];
  let popover: unknown;
  const props = {
    theme, layout: { compact: false, platform: "web" }, host: { id: "host-a" },
    workspaceId: "main", agentId: "Parent task", close() {},
    openScreen: (value: object) => screens.push({ ...value }),
    openPopover: (component: unknown) => { popover = component; },
  };
  const mount = (component: unknown) => harness.mount(() => harness.react.createElement(component as never, props));
  await slots.get("addCommandCenterItem/board")!.onSelect!(props);
  assert.deepEqual(screens, [{ screenId: "board" }]);
  const board = mount(slots.get("addScreen/board")!.Component);
  await board.settle();
  assert.ok(board.findButtonExact("Open Parent task"));
  assert.ok(board.findButtonExact("Open Nested task"));
  assert.doesNotMatch(board.readText(), /Work and cleanup board/);
  board.unmount();
  const pill = mount(slots.get("addComposerPillItem/topic-progress")!.Component);
  await pill.settle();
  const button = pill.root.findAllByType("ComposerPill")[0]!;
  assert.match(String(button.props.title), /Parent task.*Subtasks 0\/1/);
  (button.props.onPress as () => void)();
  assert.equal(typeof popover, "function");
  const panel = mount(popover);
  await panel.settle();
  assert.ok(panel.findButtonExact("Split Nested task"));
  assert.ok(panel.findButtonExact("Archive topic"));
  panel.unmount();
  pill.unmount();
}

async function assertSmokeSidebarMount(params: {
  readonly harness: ReturnType<typeof createInMemoryReact>;
  readonly theme: object;
  readonly sidebarSlot: RegisteredSlot;
  readonly events: string[];
  readonly openedScreens: unknown[];
  readonly getRpcCalls: () => number;
}): Promise<void> {
  const { harness, sidebarSlot, events, openedScreens, getRpcCalls } = params;
  assert.ok(typeof sidebarSlot.Component === "function");
  const ui = harness.mount(() =>
    harness.react.createElement(sidebarSlot.Component as never, {
      theme: params.theme,
      layout: { compact: false, platform: "web" },
      active: { workspace: null, agent: null },
      navigation: { openWorkspace() {}, openAgent() {} },
      dismiss: () => { events.push("dismiss"); },
    }),
  );
  await ui.settle();

  const text = ui.readText();
  assert.match(text, /Workspace/, "compiled clientBundle must render WorkspaceSidebar title");
  assert.ok(ui.findButtonExact("Display preferences"), "compiled clientBundle must render display preferences button");
  assert.ok(ui.findButtonExact("Try"), "compiled clientBundle must render Try shortcut button");
  assert.equal(getRpcCalls(), 0, "collapsed compiled WorkspaceSidebar must make 0 useRpc calls");
  assert.deepEqual(events, []);
  assert.deepEqual(openedScreens, []);

  const board = ui.findButtonExact("Work board")!;
  (board.props.onPress as () => void)();
  assert.deepEqual(events.splice(0), ["dismiss", "openScreen:board"]);
  assert.deepEqual(openedScreens.splice(0), [{ screenId: "board" }]);
  const tryBtn = ui.findButtonExact("Try");
  assert.ok(tryBtn, "compiled clientBundle must expose top-bar Try Pressable");
  (tryBtn.props.onPress as () => void)();
  ui.render();
  await ui.settle();

  assert.deepEqual(events, ["dismiss", "openScreen:try"], "dismiss() must run strictly before openScreen()");
  assert.deepEqual(openedScreens, [{ screenId: "try" }]);
  assert.equal(getRpcCalls(), 0);
  ui.unmount();
}

async function verifyClientBundle(bundle: string) {
  const runtimeRequire = createRequire(join(app, "package.json"));
  const translations = await import(join(app, "node_modules", "@getpaseo/plugin/dist/client/translations.js"));
  const runtime = new translations.PluginTranslationRuntime({ getLocale: () => "en", subscribe: () => () => {} });
  const added: string[] = [];
  const removed: string[] = [];
  const legacySidebarItems = new Set<string>();
  const slots = new Map<string, RegisteredSlot>();
  const events: string[] = [];
  const openedScreens: unknown[] = [];
  let rpcCalls = 0;

  function registry(method: string, ids = new Set<string>()) {
    return (slot: RegisteredSlot) => {
      const slash = method === "addSlashCommand";
      const id = slash ? slot.name : slot.id;
      assert.ok(id && /^[a-z][a-z0-9-]*$/.test(id));
      if (ids.has(id)) throw new Error(slash ? "Duplicate client slash command: " + id : "Duplicate " + method + ": " + id);
      runtime.resolve(translations.requirePluginText(slash ? slot.description : slot.title));
      if (slot.argumentHint !== undefined) runtime.resolve(translations.requirePluginText(slot.argumentHint));
      ids.add(id);
      const key = method + "/" + id;
      added.push(key);
      slots.set(key, slot);
      return () => {
        assert.ok(ids.delete(id));
        removed.push(key);
      };
    };
  }

  const client = {
    i18n: runtime,
    openScreen: (input: { screenId?: string }) => {
      events.push("openScreen:" + String(input?.screenId ?? ""));
      openedScreens.push(input);
    },
    addScreen: registry("addScreen"),
    addComposerPillItem: registry("addComposerPillItem"),
    addSettingsScreen: registry("addSettingsScreen"),
    addSidebarItem: registry("addSidebarItem", legacySidebarItems),
    addSidebarHeaderItem: registry("addSidebarHeaderItem", legacySidebarItems),
    addSidebarFooterItem: registry("addSidebarFooterItem"),
    addSidebarView: registry("addSidebarView"),
    addCommandCenterItem: registry("addCommandCenterItem"),
    addSlashCommand: registry("addSlashCommand"),
  };

  try {
    const example = { name: "try", description: "Try", context: "workspace" };
    const remove = client.addSlashCommand(example);
    assert.throws(() => client.addSlashCommand({ ...example, context: "agent" }), /Duplicate client slash command: try/);
    remove();
    added.length = removed.length = 0;
    slots.clear();

    const host = await createSmokeHostStubs(translations, runtime, () => { rpcCalls += 1; });
    const factory = globalThis.eval(bundle) as (req: (name: string) => unknown) => {
      default(c: typeof client): () => Promise<void>;
    };
    const { default: contribute } = factory((name: string) => {
      assert.ok(ALLOWED_EXTERNAL_SPECIFIERS.has(name), `disallowed external specifier in clientBundle: ${name}`);
      return host.modules[name] ?? runtimeRequire(name);
    });

    const dispose = contribute(client);
    assert.deepEqual(added, [
      "addScreen/try",
      "addScreen/board",
      "addComposerPillItem/topic-progress",
      "addSidebarHeaderItem/launcher",
      "addSidebarView/paseo-workspace",
      "addSettingsScreen/settings",
      "addCommandCenterItem/open",
      "addCommandCenterItem/board",
      "addCommandCenterItem/graduate",
      "addCommandCenterItem/stow",
      "addSlashCommand/try",
    ]);

    const sidebarSlot = slots.get("addSidebarView/paseo-workspace");
    assert.ok(sidebarSlot);
    assert.equal(translations.isPluginMessage(sidebarSlot.title), true);
    assert.equal(runtime.resolve(translations.requirePluginText(sidebarSlot.title), "en"), "Workspace");
    assert.equal(runtime.resolve(translations.requirePluginText(sidebarSlot.title), "zh-CN"), "工作台");
    await assertSmokeSidebarMount({ ...host, sidebarSlot, events, openedScreens, getRpcCalls: () => rpcCalls });
    await assertSmokeWorkbench(host, slots);
    assert.equal(rpcCalls, 0);

    await dispose();
    assert.deepEqual(removed, added.slice().reverse());
  } finally {
    runtime.dispose();
  }
}

type Compiled = { manifest: { id: string }; clientBundle: string; serverBundle: string };
let compiled: Promise<Compiled> | undefined;
function compile() {
  return compiled ??= (async () => {
    const copy = await mkdtemp(join(tmpdir(), "paseo-workspace-test-compiler-"));
    try {
      await cp(REPO_ROOT, copy, {
        recursive: true,
        filter: path => ![".git", "node_modules", ".cache"].includes(basename(path)),
      });
      assert.ok(!existsSync(join(copy, "node_modules")));
      assert.ok(!existsSync(join(copy, ".cache")));
      const { compileDirectoryPlugin } = await import(entry);
      return await compileDirectoryPlugin(copy, "0.20.2") as Compiled;
    } finally {
      await rm(copy, { recursive: true, force: true });
    }
  })();
}
const skip = process.env.REQUIRE_PASEO_COMPILER !== "1" && !existsSync(entry) && "Paseo compiler unavailable";

test("Paseo 0.20.2 compiles both surfaces from a dependency-free, cache-free checkout", { skip }, async () => {
  assert.equal(existsSync(join(REPO_ROOT, ".cache")), false);
  assert.equal(existsSync(join(REPO_ROOT, "node_modules")), false);
  const result = await compile();
  assert.equal(result.manifest.id, "paseo-workspace");
  assert.ok(result.clientBundle?.length > 0);
  await verifyClientBundle(result.clientBundle);
  assert.ok(result.serverBundle?.length > 0);
  const { evaluateBundle } = await import(join(compiler, "bundle-evaluator.js"));
  assert.equal(typeof evaluateBundle(result.serverBundle), "function");
  assert.equal(existsSync(join(REPO_ROOT, ".cache")), false);
  assert.equal(existsSync(join(REPO_ROOT, "node_modules")), false);
});

// Hermes may ship without Intl, or with a partial one. Each variant runs the real client bundle in its own
// realm; the defineTranslations stub consults that realm's Intl exactly like the SDK's locale validation.
const intlVariants = [
  { name: "intact Intl", setup: "", sdk: true },
  { name: "deleted Intl", setup: "delete globalThis.Intl;", sdk: false },
  { name: "frozen empty Intl", setup: "Object.defineProperty(globalThis, 'Intl', { value: Object.freeze({}), writable: false, configurable: false });", sdk: false },
  {
    name: "frozen Intl without getCanonicalLocales",
    sdk: false,
    setup: "Object.defineProperty(globalThis, 'Intl', { value: Object.freeze({ getCanonicalLocales: undefined }), writable: false, configurable: false });",
  },
  {
    name: "Intl that only canonicalizes en",
    sdk: false,
    setup: "Object.defineProperty(globalThis, 'Intl', { value: Object.freeze({ getCanonicalLocales: l => l === 'en' ? ['en'] : [] }), writable: false, configurable: false });",
  },
];

const globalSnapshot = (context: Context) => runInContext(`(() => {
  const out = new Map();
  for (const key of Reflect.ownKeys(globalThis)) {
    const d = Object.getOwnPropertyDescriptor(globalThis, key);
    out.set(key, [d.value, d.get, d.set, d.writable, d.configurable, d.enumerable]);
  }
  if (typeof Intl === "object" && Intl) for (const key of Reflect.ownKeys(Intl)) out.set("Intl." + String(key), [Intl[key]]);
  return out;
})()`, context) as Map<unknown, unknown[]>;

for (const variant of intlVariants) test("client bundle runs with " + variant.name + " and writes no globals", { skip }, async () => {
  const { clientBundle } = await compile();
  assert.doesNotMatch(clientBundle, /\bIntl\b/, "the client bundle itself never references Intl");
  const runtimeRequire = createRequire(join(app, "package.json"));
  const translations = await import(join(app, "node_modules", "@getpaseo/plugin/dist/client/translations.js"));
  const context = createContext({});
  runInContext(variant.setup, context);
  const before = globalSnapshot(context);
  const realmDefine = (runInContext(`(real) => (definition) => {
    for (const locale of Object.keys(definition.resources)) {
      if (Intl.getCanonicalLocales(locale)[0] !== locale) throw new Error("Translation locale must be canonical: " + locale);
    }
    return real(definition);
  }`, context) as (real: unknown) => unknown)(translations.defineTranslations);
  let locale = "en";
  const runtime = new translations.PluginTranslationRuntime({ getLocale: () => locale, subscribe: () => () => {} });
  const host = await createSmokeHostStubs({ ...translations, defineTranslations: realmDefine }, runtime, assert.fail, () => locale);
  const factory = runInContext(clientBundle, context) as (require: (name: string) => unknown) => {
    default(client: object): () => Promise<void>;
  };
  const { default: contribute } = factory(name => host.modules[name] ?? runtimeRequire(name));
  function readSettings(component: unknown) {
    const ui = host.harness.mount(() => host.harness.react.createElement(component as never, { theme: host.theme }));
    const text = ui.readText();
    ui.unmount();
    return text;
  }
  try {
    for (const round of [1, 2]) {
      const slots = new Map<string, RegisteredSlot>();
      const register = (method: string) => (slot: RegisteredSlot) => {
        const text = method === "addSlashCommand" ? slot.description : slot.title;
        assert.equal(typeof runtime.resolve(translations.requirePluginText(text)), "string");
        if (slot.argumentHint !== undefined) runtime.resolve(translations.requirePluginText(slot.argumentHint));
        assert.equal(variant.sdk ? translations.isPluginMessage(text) : typeof text === "string", true, method + " label mode");
        slots.set(method + "/" + (slot.id ?? slot.name), slot);
        return () => { slots.delete(method + "/" + (slot.id ?? slot.name)); };
      };
      const client = {
        i18n: runtime,
        openScreen() {},
        ...Object.fromEntries(
          ["addScreen", "addComposerPillItem", "addSidebarHeaderItem", "addSidebarView", "addSettingsScreen", "addCommandCenterItem", "addSlashCommand"]
            .map(method => [method, register(method)]),
        ),
      };
      const dispose = contribute(client);
      assert.equal(runtime.resolve(slots.get("addScreen/try")!.title), "Paseo Try");
      assert.equal(runtime.resolve(slots.get("addScreen/board")!.title), "Work and cleanup board");
      assert.equal(runtime.resolve(slots.get("addComposerPillItem/topic-progress")!.title), "Topic progress");
      assert.equal(runtime.resolve(slots.get("addSidebarView/paseo-workspace")!.title), "Workspace");
      if (variant.sdk) {
        assert.equal(runtime.resolve(slots.get("addSidebarView/paseo-workspace")!.title, "zh-CN"), "工作台");
      }
      await assertSmokeWorkbench(host, slots);
      const settings = slots.get("addSettingsScreen/settings")!.Component!;
      const stow = slots.get("addCommandCenterItem/stow")!;
      const locales: [string, string, string][] = [
        ["en", "Loading…", "Finish active sessions first."],
        ["zh-CN", "正在加载…", "请先结束活跃会话。"],
      ];
      if (!variant.sdk) locales.push(["zh_CN", "正在加载…", "请先结束活跃会话。"]);
      for (const [next, loading, blocked] of locales) {
        locale = next;
        assert.equal(readSettings(settings), loading, "useText() in " + next + " (round " + round + ")");
        const error = await stow.onSelect!({
          workspace: { directory: "/fixture/x" },
          openScreen() {},
          rpc: async () => ({ processed: [], blocked: [{ path: "/fixture/x", code: "ERR_ACTIVE_SESSION", reason: "busy" }] }),
        }).then(() => null, (e: Error) => e.message);
        assert.equal(error, blocked, "resolveMessage in " + next);
      }
      await dispose();
      assert.equal(slots.size, 0);
      locale = "zh-CN";
      if (!variant.sdk) assert.equal(readSettings(settings), "Loading…", "disposal unbinds the locale");
      locale = "en";
    }
  } finally {
    runtime.dispose();
  }
  const after = globalSnapshot(context);
  assert.deepEqual([...after.keys()], [...before.keys()], "no global or Intl keys added or removed");
  for (const [key, value] of before) assert.ok(value.every((v, i) => Object.is(v, after.get(key)![i])), "global changed: " + String(key));
});
