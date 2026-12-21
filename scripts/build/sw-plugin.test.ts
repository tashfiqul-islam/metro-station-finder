import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  SHELL_MISMATCH,
  listFiles,
  manifestPaths,
  serviceWorkerPlugin,
  shellFile,
  shellPaths,
  versionOf,
  writeWorker,
  type WorkerConfig,
} from "./sw-plugin.ts";

const MANIFEST = JSON.stringify({
  "index.html": { file: "assets/index-a1.js", css: ["assets/index-a1.css"], isEntry: true },
  "src/x.ts": { file: "assets/x-b2.js", assets: ["assets/font-c3.woff2"] },
});

async function fixture(
  manifest: string | null = MANIFEST,
  changes: Record<string, string> = {},
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "metro-sw-"));
  const files: Record<string, string> = {
    "index.html": "<html></html>",
    "assets/index-a1.js": "a",
    "assets/index-a1.css": "b",
    "assets/x-b2.js": "c",
    "assets/font-c3.woff2": "d",
    "icons/icon-192.png": "e",
    "icons/icon-512.png": "big",
    "icons/icon-maskable-192.png": "m1",
    "icons/icon-maskable-512.png": "m2",
    "icons/icon-monochrome-512.png": "mono",
    "og/og-default.png": "share",
    "screenshots/fare-narrow.png": "shot1",
    "screenshots/fare-wide.png": "shot2",
    "theme-boot.js": "f",
    "favicon.ico": "i",
    "manifest.webmanifest": "{}",
    _headers: "/*",
    ".assetsignore": ".vite",
    "robots.txt": "User-agent: *",
    "licenses.txt": "OFL",
    "assets/index-a1.js.map": "{}",
    ...changes,
  };
  for (const [name, text] of Object.entries(files)) {
    await mkdir(join(root, name, ".."), { recursive: true });
    await writeFile(join(root, name), text);
  }
  if (manifest !== null) {
    await mkdir(join(root, ".vite"));
    await writeFile(join(root, ".vite", "manifest.json"), manifest);
  }
  return root;
}

const failureOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof Error ? error.message : "not an error"),
  );

const changedLogic = (config: WorkerConfig): Promise<string> =>
  Promise.resolve(`// worker v2\nconst SW_CONFIG=${JSON.stringify(config)};`);

const bundle = (config: WorkerConfig): Promise<string> =>
  Promise.resolve(`// worker\nconst SW_CONFIG=${JSON.stringify(config)};`);

// METRO-106, METRO-122 and planning#303: the large, maskable and monochrome icons, the share image and the manifest
// screenshots are never precached.
test("METRO-106 shellPaths: the page first as /, then built and public files, never the rest", async () => {
  const root = await fixture();
  try {
    expect(shellPaths(await listFiles(root))).toEqual([
      "/",
      "/assets/font-c3.woff2",
      "/assets/index-a1.css",
      "/assets/index-a1.js",
      "/assets/x-b2.js",
      "/favicon.ico",
      "/icons/icon-192.png",
      "/manifest.webmanifest",
      "/theme-boot.js",
    ]);
    expect(shellPaths(["sw.js", "a.txt"])).toEqual(["/a.txt"]);
    // planning#324: the 404 pages and the 404 page's own files are never precached.
    expect(
      shellPaths([
        "index.html",
        "404.html",
        "station/404.html",
        "fare/404.html",
        "assets/not-found-a1.js",
        "assets/not-found-b2.css",
        "assets/index-a1.js",
      ]),
    ).toEqual(["/", "/assets/index-a1.js"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("planning#244 a route's own page is precached by the path that serves it, and read from its file", async () => {
  const root = await fixture(MANIFEST, {
    "fare.html": "<html>fare</html>",
    "station/farmgate.html": "<html>farmgate</html>",
    "fare/farmgate/agargaon.html": "<html>pair</html>",
  });
  try {
    expect(shellPaths(await listFiles(root))).toContain("/fare");
    expect(shellPaths(await listFiles(root))).not.toContain("/fare.html");
    // planning#305: a station's page, under its route's folder, by the path that serves it.
    expect(shellPaths(await listFiles(root))).toContain("/station/farmgate");
    expect(shellPaths(await listFiles(root))).not.toContain("/station/farmgate.html");
    expect(shellFile("/station/farmgate")).toBe("station/farmgate.html");
    // planning#306: a fare pair's page is never precached; offline, `/fare` answers it (`pageKey`).
    expect(shellPaths(await listFiles(root)).filter((path) => path.startsWith("/fare/"))).toEqual(
      [],
    );
    expect(shellFile("/icons/icon-192.png")).toBe("icons/icon-192.png");
    expect(shellFile("/")).toBe("index.html");
    expect(shellFile("/fare")).toBe("fare.html");
    expect(shellFile("/robots.txt")).toBe("robots.txt");
    expect(shellFile("/assets/x-b2.js")).toBe("assets/x-b2.js");
    // The page's bytes are in the version: a changed route page gives a new cache name.
    const config = await writeWorker(root, { bundle, kill: false });
    await writeFile(join(root, "fare.html"), "<html>changed</html>");
    expect((await writeWorker(root, { bundle, kill: false })).version).not.toBe(config.version);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("METRO-106 manifestPaths reads file, css and assets, and rejects other shapes", () => {
  expect(manifestPaths(MANIFEST)).toEqual([
    "/assets/index-a1.js",
    "/assets/index-a1.css",
    "/assets/x-b2.js",
    "/assets/font-c3.woff2",
  ]);
  expect(manifestPaths("not json")).toBeNull();
  expect(manifestPaths('{"a": {"file": "x.js", "css": [1]}}')).toBeNull();
  expect(manifestPaths('{"a": {"file": "x.js", "dynamicImports": ["b"]}}')).toEqual(["/x.js"]);
});

test("METRO-106 versionOf changes with any path or byte and ignores nothing", () => {
  const base = versionOf([["/a", new Uint8Array([1])]]);
  expect(base).toMatch(/^[0-9a-f]{12}$/u);
  expect(versionOf([["/a", new Uint8Array([2])]])).not.toBe(base);
  expect(versionOf([["/b", new Uint8Array([1])]])).not.toBe(base);
  // Length is part of the input, so moving a byte between neighbours cannot collide.
  expect(
    versionOf([
      ["/a", new Uint8Array([1, 2])],
      ["/b", new Uint8Array([3])],
    ]),
  ).not.toBe(
    versionOf([
      ["/a", new Uint8Array([1])],
      ["/b", new Uint8Array([2, 3])],
    ]),
  );
});

test("METRO-106 writeWorker writes sw.js with the list and a content version, kill off", async () => {
  const root = await fixture();
  try {
    const config = await writeWorker(root, { bundle, kill: false });
    expect(config.kill).toBe(false);
    expect(config.precache[0]).toBe("/");
    expect(config.precache).not.toContain("/sw.js");
    const written = await readFile(join(root, "sw.js"), "utf8");
    expect(written).toContain(`"version":"${config.version}"`);
    // A rebuild with identical content gives the same version; a changed shell file gives another.
    expect((await writeWorker(root, { bundle, kill: false })).version).toBe(config.version);
    await writeFile(join(root, "theme-boot.js"), "changed");
    expect((await writeWorker(root, { bundle, kill: false })).version).not.toBe(config.version);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("METRO-106 the version covers the worker's own bytes and the kill flag, not only the shell files", async () => {
  const root = await fixture();
  try {
    const normal = await writeWorker(root, { bundle, kill: false });
    // Same shell files, different worker logic: another cache name.
    const logic = await writeWorker(root, { bundle: changedLogic, kill: false });
    expect(logic.version).not.toBe(normal.version);
    // Same files and logic, kill build: another cache name again.
    const kill = await writeWorker(root, { bundle, kill: true });
    expect(kill.version).not.toBe(normal.version);
    expect(kill.kill).toBe(true);
    // The bundle is built twice: once with a placeholder to hash it, once with the real version.
    const seen: string[] = [];
    const spy = (config: WorkerConfig): Promise<string> => {
      seen.push(config.version);
      return bundle(config);
    };
    const again = await writeWorker(root, { bundle: spy, kill: false });
    expect(again.version).toBe(normal.version);
    expect(seen).toEqual(["000000000000", normal.version]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test.each([
  ["a missing manifest", null],
  ["an unreadable manifest", "nope"],
  [
    "a manifest naming a file the build lacks",
    JSON.stringify({ a: { file: "assets/gone-z9.js" } }),
  ],
])("METRO-106 writeWorker fails the build on %s", async (_name, manifest) => {
  const root = await fixture(manifest);
  try {
    expect(await failureOf(writeWorker(root, { bundle, kill: false }))).toBe(SHELL_MISMATCH);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("METRO-106 the plugin runs for the client environment only and needs an output directory", async () => {
  const plugin = serviceWorkerPlugin({ bundle, kill: false });
  expect(plugin.apply).toBe("build");
  expect(plugin.applyToEnvironment({ name: "client" })).toBe(true);
  expect(plugin.applyToEnvironment({ name: "metro_scaffold" })).toBe(false);
  expect(await failureOf(plugin.writeBundle.handler({}))).toBe(SHELL_MISMATCH);
  const root = await fixture();
  try {
    await plugin.writeBundle.handler({ dir: root });
    expect(await readFile(join(root, "sw.js"), "utf8")).toContain("SW_CONFIG");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
