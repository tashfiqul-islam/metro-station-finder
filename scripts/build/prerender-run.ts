/**
 * The prerender's own process (planning#244, spawned by `scripts/build/prerender.ts`): runs the server build of
 * `apps/web/src/prerender.tsx` on a happy-dom document at `/` and prints its result as JSON. A process of its own, so
 * the document's globals never reach the Vite build, and the build's tests never load the built bundle.
 */
import { pathToFileURL } from "node:url";

import { Window } from "happy-dom";

/** The globals the app's modules and React read while the prerender runs. */
const GLOBALS = [
  "document",
  "navigator",
  "location",
  "localStorage",
  "sessionStorage",
  "matchMedia",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "onbeforeunload",
  "HTMLElement",
  "Node",
] as const;

const [bundle] = process.argv.slice(2);
if (bundle === undefined) throw new Error("prerender-run: no bundle given");
const window = new Window({ url: "http://localhost/" });
const define = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
define("window", window);
for (const name of GLOBALS) define(name, Reflect.get(window, name));
/** The built bundle, typed as what it is until checked: something the prerender cannot trust yet. */
const load = async (url: string): Promise<unknown> => import(url);
const module = await load(pathToFileURL(bundle).href);
const isRun = (value: unknown): value is () => Promise<unknown> => typeof value === "function";
const run: unknown =
  typeof module === "object" && module !== null ? Reflect.get(module, "prerender") : null;
if (!isRun(run)) throw new Error("prerender-run: the bundle has no prerender()");
process.stdout.write(JSON.stringify(await run()));
await window.happyDOM.close();
