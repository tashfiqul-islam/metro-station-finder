/**
 * The prerender's own process, spawned by `prerender.ts` so the document's globals never reach the Vite build. It runs
 * the server build of `apps/web/src/prerender.tsx` at each given path in turn and prints a JSON array of
 * `{ path, page }`, in the order given.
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

const [bundle, ...paths] = process.argv.slice(2);
const [first] = paths;
if (bundle === undefined || first === undefined)
  throw new Error("prerender-run: no bundle or path given");
const pageURL = (path: string) => new URL(path, "http://localhost/").href;
const window = new Window({ url: pageURL(first) });
const define = (name: string, value: unknown) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
define("window", window);
for (const name of GLOBALS) define(name, Reflect.get(window, name));
/** The built bundle, untrusted until checked. */
const load = async (url: string): Promise<unknown> => import(url);
const module = await load(pathToFileURL(bundle).href);
const isRun = (value: unknown): value is () => Promise<unknown> => typeof value === "function";
const run: unknown =
  typeof module === "object" && module !== null ? Reflect.get(module, "prerender") : null;
if (!isRun(run)) throw new Error("prerender-run: the bundle has no prerender()");
const results: { readonly path: string; readonly page: unknown }[] = [];
for (const path of paths) {
  window.happyDOM.setURL(pageURL(path));
  results.push({ path, page: await run() });
}
process.stdout.write(JSON.stringify(results));
await window.happyDOM.close();
