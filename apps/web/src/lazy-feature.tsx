import { Component, Suspense, lazy, type ComponentType, type ReactNode } from "react";

import { Icon } from "./icons/Icon";
import { refresh } from "./icons/shapes/refresh";

import "./styles/components/button.css";
import "./styles/components/empty.css";
import "./styles/components/lazy.css";
import "./styles/components/skeleton.css";

/** All copy of the lazy-loading helper (fixed, English only; never an error message). */
export const lazyCopy = {
  loading: "Loading",
  failed: "This part of the page could not be loaded. Reload the page to try again.",
  reload: "Reload the page",
} as const;

export type FeatureLoader<P extends object> = () => Promise<{ default: ComponentType<P> }>;
export type Reload = () => void;

const reloadPage: Reload = () => {
  window.location.reload();
};

interface Props<P extends object> {
  readonly Feature: ComponentType<P>;
  readonly featureProps: P;
  readonly reload: Reload;
  /** What shows while the chunk loads; `null` or `false` for a secondary feature (see `lazyFeature`). */
  readonly pending: ReactNode;
}
interface State {
  readonly failed: boolean;
  /** An error that did not come from loading the chunk: the feature's own render error. Rethrown, never shown. */
  readonly foreign: { readonly error: unknown } | null;
}

/** Errors a loader rejected with. Only these mean "the chunk could not be loaded"; any other error is the feature's own. */
const loadErrors = new WeakSet();

/**
 * Hooks every lazy load waits on (planning#268), set by `lazy-hooks.ts` in the route table chunk so the entry carries
 * only this object: `applied` before a loaded feature draws, `failed` before a failure shows.
 */
export const loadHooks: { applied?: () => Promise<void>; failed?: Promise<unknown> } = {};

/**
 * Pending state (handoff rev 10, "Lazy-loaded sections"): the word "Loading" in a polite status region
 * (`<output>` is `role="status"`), under three shimmer bars that are `aria-hidden`; `skeleton.css` makes the
 * bars static under `prefers-reduced-motion`. The meaning is the text, never the motion. On a fast load it can
 * flash for a moment; accepted as a known minor (ADR-0022). `quiet` draws the same box without the status role, for
 * a place where another region already announces (a route after a navigation, planning#160).
 */
export function Pending({ quiet = false }: { readonly quiet?: boolean }): ReactNode {
  const Box = quiet ? "div" : "output";
  return (
    <Box className="lazy">
      {pendingText}
      {pendingBars}
    </Box>
  );
}

// Static, so module-level: the React Compiler adds no per-instance cache for them (first-visit budget, planning#294).
const pendingText = <span className="lazy__text">{lazyCopy.loading}</span>;
const pendingBars = (
  <span className="lazy__bars" aria-hidden="true">
    <span className="skeleton__bar" />
    <span className="skeleton__bar" />
    <span className="skeleton__bar skeleton__bar--short" />
  </span>
);

/** A feature's component once its import has settled: the component, or null when the import failed. */
type Settled<P extends object> = ComponentType<P> | null;

/** Imports of one kind of feature, each started once per loader and kept once settled (`settledCache`). */
export interface SettledCache<P extends object> {
  /** Starts the loader's import, once; resolves to the settled feature. */
  readonly load: (load: FeatureLoader<P>) => Promise<Settled<P>>;
  /** The settled feature, or undefined while the import has not settled. */
  readonly get: (load: FeatureLoader<P>) => Settled<P> | undefined;
  /** The loader's one import as started: its module, or its first rejection, never a second request (planning#276). */
  readonly started: (load: FeatureLoader<P>) => ReturnType<FeatureLoader<P>>;
}

/** Drawn for a module with no default export: a render error, so it reaches the root error boundary (planning#276). */
function NoDefault(): never {
  throw new TypeError("A lazy feature's module has no default export");
}

/**
 * Keeps each feature import once it settles (planning#259), so a component can draw a settled feature without a
 * Suspense boundary: `React.lazy` always suspends on its first render, and React 19 holds the reveal that follows
 * until 300 ms after its fallback was shown, although the chunk is already in. A failed import settles as null; draw
 * it through `lazyFeature` with `started`, whose boundary shows the fixed failure region.
 */
export function settledCache<P extends object>(): SettledCache<P> {
  const imports = new WeakMap<FeatureLoader<P>, ReturnType<FeatureLoader<P>>>();
  const settled = new WeakMap<FeatureLoader<P>, Settled<P>>();
  const started = (load: FeatureLoader<P>): ReturnType<FeatureLoader<P>> => {
    const known = imports.get(load) ?? load();
    imports.set(load, known);
    return known;
  };
  return {
    load: async (load) => {
      const feature = await started(load).then(
        // A module's shape is known only at run time: a broken chunk can lack its default.
        (module: { readonly default?: ComponentType<P> }) => module.default ?? NoDefault,
        () => null,
      );
      settled.set(load, feature);
      return feature;
    },
    get: (load) => settled.get(load),
    started,
  };
}

/** Gives each failure region its own message id, so two failed features on one page never share one. A module counter, because a class component cannot use `useId`. */
let failureCount = 0;

/**
 * Class component because React has no hook for error boundaries. A rejected `import()` (offline, chunk
 * 404) throws when React reads the lazy component and lands here. The button reloads the page instead of
 * importing again: React caches a rejected `lazy` result, a browser may cache a failed `import()` of the
 * same specifier for the life of the document (Unverified), and after a deploy an old page asks for hashed
 * chunks that no longer exist; only a reload fetches the new HTML and chunk names. The error is not kept
 * or rendered; the root callbacks in `report-error.ts` log only its built-in class name.
 *
 * Accessibility: like a route change, the failure takes focus (a `tabIndex={-1}` region named by the fixed
 * text through `aria-labelledby`, which is read once when focus lands) and has NO `role="alert"`; an alert plus moved focus can
 * announce the same text twice. The visible focus ring comes from `base.css` (`section:focus`, forced on script focus; METRO-118).
 */
class FeatureBoundary<P extends object> extends Component<Props<P>, State> {
  override state: State = { failed: false, foreign: null };
  private readonly messageId = `lazy-msg-${String(++failureCount)}`;
  private readonly focusRegion = (node: HTMLElement | null): void => {
    node?.focus();
  };
  /**
   * A secondary feature's failure status is in the page empty first and gets its text on the next task, so
   * assistive technology is already watching when the words arrive (the rule `ToastLive` follows). Read once.
   */
  private readonly speak = (node: HTMLOutputElement | null): void => {
    if (node !== null)
      setTimeout(() => {
        node.textContent = lazyCopy.failed;
      });
  };

  static getDerivedStateFromError(error: unknown): State {
    const fromLoader = typeof error === "object" && error !== null && loadErrors.has(error);
    return fromLoader ? { failed: true, foreign: null } : { failed: false, foreign: { error } };
  }

  override render(): ReactNode {
    // The feature's own render error is not a load failure: pass it up to the root error boundary unchanged
    // (METRO-105: the landing slice is a lazy feature, and its render errors keep the "Try again" fallback).
    if (this.state.foreign !== null) {
      const { error } = this.state.foreign;
      throw error instanceof Error
        ? error
        : new Error("A feature threw a value that is not an error");
    }
    if (this.state.failed) {
      // A secondary feature (no pending status, such as the shell's map layer) does not take focus from the
      // screen: its failure text is a polite status (an <output>) instead (planning#177, ADR-0030), or plain text
      // when it must not be announced (the toast view, planning#185).
      const { pending } = this.props;
      // `null` or `false` (see `lazyFeature`); the default pending status is an element, never falsy.
      const secondary = !pending;
      return (
        <section
          className="lazy"
          ref={secondary ? null : this.focusRegion}
          aria-labelledby={this.messageId}
          tabIndex={-1}
        >
          <span className="empty__icon" aria-hidden="true">
            <Icon icon={refresh} size={24} />
          </span>
          {pending === null ? (
            <output className="lazy__text" id={this.messageId} ref={this.speak} />
          ) : (
            <p className="lazy__text" id={this.messageId}>
              {lazyCopy.failed}
            </p>
          )}
          <button type="button" className="btn btn--primary" onClick={this.props.reload}>
            {lazyCopy.reload}
          </button>
        </section>
      );
    }
    const { Feature, featureProps, pending } = this.props;
    return (
      <Suspense fallback={pending}>
        <Feature {...featureProps} />
      </Suspense>
    );
  }
}

/**
 * The route-level lazy-loading pattern (ADR-0022): `lazyFeature(() => import("./features/x/X"))` returns a
 * component that loads its chunk on first render, shows the fixed pending status meanwhile, and shows the
 * fixed failure message with a Reload button when the chunk cannot be fetched. The chunk stays out of the
 * first-visit bundle budget because Vite lists a dynamic import under `dynamicImports`, not `imports`.
 * `reload` is injectable for tests. `pending` replaces the status text while loading: a feature that is not
 * the page's main content (the line map beside the screen, METRO-111) passes `null` so one load does not
 * announce two statuses. Its failure region has the same text and Reload button, but it takes no focus and is a
 * polite status (the screen keeps focus, planning#177). `false` instead of `null` shows that text without speaking
 * it, for a feature whose own content is announced elsewhere (the toast view, whose text the shell announces).
 */
export function lazyFeature<P extends object>(
  load: FeatureLoader<P>,
  reload: Reload = reloadPage,
  pending: ReactNode = <Pending />,
): ComponentType<P> {
  const Feature = lazy(async () => {
    try {
      const loaded = await load();
      await loadHooks.applied?.();
      return loaded;
    } catch (error) {
      await loadHooks.failed;
      const failure = error instanceof Error ? error : new Error("load failed");
      loadErrors.add(failure);
      throw failure;
    }
  });
  return function LazyFeature(props: P): ReactNode {
    return (
      <FeatureBoundary Feature={Feature} featureProps={props} reload={reload} pending={pending} />
    );
  };
}
