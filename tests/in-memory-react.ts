import assert from "node:assert/strict";

export type HostProps = Record<string, unknown>;

export interface ContextObj<T = unknown> {
  readonly _defaultValue: T;
  readonly _stack: T[];
  readonly Provider: {
    readonly $$context: ContextObj<T>;
  };
}

export interface VElement {
  readonly type: string | ((props: never) => unknown) | { readonly $$context: ContextObj };
  readonly props: HostProps;
  readonly key?: string;
}

export interface RenderedNode {
  readonly type: string;
  readonly props: HostProps;
  readonly parent: RenderedNode | null;
  readonly children: (RenderedNode | string)[];
  findAllByType(type: string): RenderedNode[];
  textContent(): string;
  toJSON(): unknown;
}

interface Cell {
  value?: unknown;
  deps?: readonly unknown[];
  cleanup?: () => void;
  layout?: boolean;
}

interface RootState {
  dirty: boolean;
  layoutEffects: (() => void)[];
  effects: (() => void)[];
  postUnmountUpdates: number;
}

interface Slot {
  cells: Cell[];
  cursor: number;
  mounted: boolean;
  root: RootState;
}

interface RuntimeCtx {
  active: Slot | undefined;
}

function sameDeps(prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined): boolean {
  if (!prev || !next || prev.length !== next.length) return false;
  return prev.every((v, i) => Object.is(v, next[i]));
}

function isContextProvider(type: VElement["type"]): type is { readonly $$context: ContextObj } {
  return typeof type === "object" && type !== null && "$$context" in type;
}

function makeRenderedNode(type: string, props: HostProps, parent: RenderedNode | null): RenderedNode {
  const children: (RenderedNode | string)[] = [];
  const node: RenderedNode = {
    type,
    props,
    parent,
    children,
    findAllByType(target: string): RenderedNode[] {
      const out: RenderedNode[] = [];
      const walk = (n: RenderedNode) => {
        if (n.type === target) out.push(n);
        for (const c of n.children) if (typeof c !== "string") walk(c);
      };
      walk(node);
      return out;
    },
    textContent(): string {
      const parts: string[] = [];
      const walk = (n: RenderedNode) => {
        for (const c of n.children) {
          if (typeof c === "string") parts.push(c);
          else walk(c);
        }
      };
      walk(node);
      return parts.join("");
    },
    toJSON(): unknown {
      const serializedProps: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(props)) {
        if (k === "children" || typeof v === "function") continue;
        serializedProps[k] = v;
      }
      return {
        type,
        props: serializedProps,
        children: children.map(c => (typeof c === "string" ? c : c.toJSON())),
      };
    },
  };
  return node;
}

function nextCell(rt: RuntimeCtx): Cell {
  if (!rt.active) throw new Error("Hook called outside component render");
  return (rt.active.cells[rt.active.cursor++] ??= {});
}

function disposeSlot(slot: Slot, layoutOnly?: boolean): void {
  slot.mounted = false;
  for (const c of slot.cells) {
    if (layoutOnly !== undefined && Boolean(c.layout) !== layoutOnly) continue;
    const cleanup = c.cleanup;
    c.cleanup = undefined;
    cleanup?.();
  }
}

function createHooks(rt: RuntimeCtx) {
  function useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
    const c = nextCell(rt);
    if (!("value" in c)) c.value = typeof initial === "function" ? (initial as () => T)() : initial;
    const owner = rt.active!;
    return [
      c.value as T,
      (next: T | ((prev: T) => T)) => {
        if (!owner.mounted) {
          owner.root.postUnmountUpdates += 1;
          return;
        }
        const resolved = typeof next === "function" ? (next as (prev: T) => T)(c.value as T) : next;
        owner.root.dirty ||= !Object.is(c.value, resolved);
        c.value = resolved;
      },
    ];
  }

  function useReducer<S, A = unknown>(reducer: (state: S, action: A) => S, initial: S): [S, (action?: A) => void] {
    const c = nextCell(rt);
    if (!("value" in c)) c.value = initial;
    const owner = rt.active!;
    return [
      c.value as S,
      (action?: A) => {
        if (!owner.mounted) {
          owner.root.postUnmountUpdates += 1;
          return;
        }
        const resolved = reducer(c.value as S, action as A);
        owner.root.dirty ||= !Object.is(c.value, resolved);
        c.value = resolved;
      },
    ];
  }

  function useRef<T>(initial: T): { current: T } {
    const c = nextCell(rt);
    if (!("value" in c)) c.value = { current: initial };
    return c.value as { current: T };
  }

  function useMemo<T>(factory: () => T, deps?: readonly unknown[]): T {
    const c = nextCell(rt);
    if (!("value" in c) || !sameDeps(c.deps, deps)) {
      c.value = factory();
      c.deps = deps;
    }
    return c.value as T;
  }

  function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
    const c = nextCell(rt);
    c.layout = false;
    if (c.deps && sameDeps(c.deps, deps)) return;
    c.deps = deps;
    rt.active!.root.effects.push(() => {
      c.cleanup?.();
      c.cleanup = effect() || undefined;
    });
  }

  function useLayoutEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void {
    const c = nextCell(rt);
    c.layout = true;
    if (c.deps && sameDeps(c.deps, deps)) return;
    c.deps = deps;
    rt.active!.root.layoutEffects.push(() => {
      c.cleanup?.();
      c.cleanup = effect() || undefined;
    });
  }

  function createContext<T>(defaultValue: T): ContextObj<T> {
    const ctx: ContextObj<T> = {
      _defaultValue: defaultValue,
      _stack: [],
      Provider: { $$context: null as unknown as ContextObj<T> },
    };
    (ctx.Provider as { $$context: ContextObj<T> }).$$context = ctx;
    return ctx;
  }

  function useContext<T>(ctx: ContextObj<T>): T {
    return ctx._stack.length > 0 ? ctx._stack[ctx._stack.length - 1]! : ctx._defaultValue;
  }

  function useSyncExternalStore<T>(subscribe: (listener: () => void) => () => void, getSnapshot: () => T): T {
    const [, bump] = useReducer((n: number) => n + 1, 0);
    const value = getSnapshot();
    const stateRef = useRef({ value, getSnapshot });
    stateRef.current.value = value;
    stateRef.current.getSnapshot = getSnapshot;
    useEffect(() => {
      const onChange = () => {
        const next = stateRef.current.getSnapshot();
        if (!Object.is(stateRef.current.value, next)) {
          stateRef.current.value = next;
          bump();
        }
      };
      onChange();
      return subscribe(onChange);
    }, [subscribe]);
    return value;
  }

  return {
    useState,
    useReducer,
    useRef,
    useMemo,
    useCallback: <T>(fn: T, deps?: readonly unknown[]) => useMemo(() => fn, deps),
    useEffect,
    useLayoutEffect,
    createContext,
    useContext,
    useSyncExternalStore,
  };
}

interface VisitCtx {
  readonly rt: RuntimeCtx;
  readonly root: RootState;
  readonly slots: Map<string, Slot>;
  readonly visited: Set<string>;
}

function visitVNode(ctx: VisitCtx, child: unknown, path: string, parent: RenderedNode): void {
  if (child === null || child === undefined || typeof child === "boolean") return;
  if (typeof child === "string" || typeof child === "number") {
    parent.children.push(String(child));
    return;
  }
  if (Array.isArray(child)) {
    child.forEach((item, index) => {
      const key = item && typeof item === "object" && "key" in item && (item as { key?: unknown }).key !== undefined
        ? String((item as { key?: unknown }).key)
        : String(index);
      visitVNode(ctx, item, `${path}/${key}`, parent);
    });
    return;
  }
  if (typeof child !== "object") return;
  const el = child as VElement;
  if (el.type === "Fragment") {
    visitVNode(ctx, el.props.children, `${path}/frag`, parent);
    return;
  }
  if (isContextProvider(el.type)) {
    const context = el.type.$$context;
    context._stack.push(el.props.value);
    try {
      visitVNode(ctx, el.props.children, `${path}/ctx`, parent);
    } finally {
      context._stack.pop();
    }
    return;
  }
  if (typeof el.type === "function") {
    const id = `${path}/${el.type.name || "Anon"}/${el.key ?? ""}`;
    ctx.visited.add(id);
    let slot = ctx.slots.get(id);
    if (!slot) {
      slot = { cells: [], cursor: 0, mounted: true, root: ctx.root };
      ctx.slots.set(id, slot);
    }
    const prev = ctx.rt.active;
    ctx.rt.active = slot;
    ctx.rt.active.cursor = 0;
    let rendered: unknown;
    try {
      rendered = el.type(el.props as never);
    } finally {
      ctx.rt.active = prev;
    }
    visitVNode(ctx, rendered, id, parent);
    return;
  }
  const node = makeRenderedNode(el.type, el.props, parent);
  parent.children.push(node);
  visitVNode(ctx, el.props.children, `${path}/body`, node);
  if (el.props.trailing !== undefined) {
    visitVNode(ctx, el.props.trailing, `${path}/trailing`, node);
  }
}

function mountRoot(rt: RuntimeCtx, elementOrFn: VElement | (() => VElement)) {
  const root: RootState = { dirty: false, layoutEffects: [], effects: [], postUnmountUpdates: 0 };
  const slots = new Map<string, Slot>();
  const visited = new Set<string>();
  let mounted = true;
  let tree = makeRenderedNode("Root", {}, null);

  const assertNoLateUpdates = () => {
    assert.equal(root.postUnmountUpdates, 0, "setState called after component unmount");
  };

  function renderPass() {
    assert.ok(mounted, "cannot render unmounted root");
    assertNoLateUpdates();
    root.dirty = false;
    tree = makeRenderedNode("Root", {}, null);
    visited.clear();
    root.layoutEffects = [];
    root.effects = [];
    const rootEl = typeof elementOrFn === "function" ? elementOrFn() : elementOrFn;
    visitVNode({ rt, root, slots, visited }, rootEl, "root", tree);
    const unmounted: Slot[] = [];
    for (const [id, slot] of slots) {
      if (!visited.has(id)) {
        slots.delete(id);
        slot.mounted = false;
        unmounted.push(slot);
      }
    }
    for (const slot of unmounted) disposeSlot(slot, true);
    for (const effect of root.layoutEffects) effect();
    for (const slot of unmounted) disposeSlot(slot, false);
    for (const effect of root.effects) effect();
  }

  function render() {
    renderPass();
    for (let guard = 0; guard < 12 && mounted && root.dirty; guard += 1) renderPass();
  }

  render();

  return {
    get root() {
      return tree;
    },
    render,
    assertNoLateUpdates,
    async settle(rounds = 15) {
      for (let i = 0; i < rounds; i += 1) {
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        assertNoLateUpdates();
        if (!mounted) return;
        if (root.dirty) render();
        else return;
      }
      if (mounted && root.dirty) render();
    },
    unmount() {
      mounted = false;
      const remaining = [...slots.values()];
      slots.clear();
      for (const slot of remaining) slot.mounted = false;
      for (const slot of remaining) disposeSlot(slot, true);
      for (const slot of remaining) disposeSlot(slot, false);
      assertNoLateUpdates();
    },
    readText: () => tree.findAllByType("Text").map(n => n.textContent()).join(" | "),
    toJSON: () => tree.toJSON(),
    findButtonPrefix: (prefix: string) =>
      tree.findAllByType("Pressable").find(b => typeof b.props.accessibilityLabel === "string" && b.props.accessibilityLabel.startsWith(prefix)),
    findButtonExact: (label: string) =>
      tree.findAllByType("Pressable").find(b => b.props.accessibilityLabel === label),
  };
}

/**
 * Lightweight zero-install, zero-disk-cache in-memory React harness supporting
 * contexts, memo/callback/reducer, and `useSyncExternalStoreWithSelector` so
 * Paseo runtime's real `@getpaseo/plugin/dist/client/client-state.js` runs directly in memory.
 */
export function createInMemoryReact() {
  const rt: RuntimeCtx = { active: undefined };
  const hooks = createHooks(rt);

  function useSyncExternalStoreWithSelector<S, R>(
    subscribe: (listener: () => void) => () => void,
    getSnapshot: () => S,
    _getServerSnapshot: (() => S) | undefined,
    selector: (snapshot: S) => R,
    isEqual?: (a: R, b: R) => boolean,
  ): R {
    const cacheRef = hooks.useRef<{ hasValue: boolean; value?: R }>({ hasValue: false });
    const selectorRef = hooks.useRef(selector);
    selectorRef.current = selector;
    const equalRef = hooks.useRef(isEqual);
    equalRef.current = isEqual;
    const snapRef = hooks.useRef(getSnapshot);
    snapRef.current = getSnapshot;

    const getSelection = hooks.useMemo(
      () => () => {
        const nextSel = selectorRef.current(snapRef.current());
        if (cacheRef.current.hasValue && equalRef.current?.(cacheRef.current.value as R, nextSel)) {
          return cacheRef.current.value as R;
        }
        cacheRef.current.hasValue = true;
        cacheRef.current.value = nextSel;
        return nextSel;
      },
      [],
    );
    return hooks.useSyncExternalStore(subscribe, getSelection);
  }

  const jsx = (type: VElement["type"], props: HostProps, key?: string): VElement => ({ type, props, key });
  const createElement = (type: VElement["type"], props: HostProps | null, ...children: unknown[]): VElement => {
    const merged: HostProps = { ...(props ?? {}) };
    if (children.length === 1) merged.children = children[0];
    else if (children.length > 1) merged.children = children;
    return { type, props: merged, key: merged.key !== undefined ? String(merged.key) : undefined };
  };

  return {
    react: { ...hooks, createElement, Fragment: "Fragment" },
    jsxRuntime: { jsx, jsxs: jsx, Fragment: "Fragment" },
    useSyncExternalStoreWithSelector,
    mount: (elementOrFn: VElement | (() => VElement)) => mountRoot(rt, elementOrFn),
  };
}
