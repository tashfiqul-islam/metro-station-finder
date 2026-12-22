import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { isRecord } from "../lib/guards.ts";
import { expectRejection } from "../lib/test-support.ts";
import type { Rasteriser } from "./brand-chromium.ts";
import {
  BRAND_DIR,
  COPY_JOBS,
  ICO_JOBS,
  LOCK_FILE,
  MANIFEST,
  MANIFEST_JSON,
  MANIFEST_OFFLINE_CLAIM,
  PNG_JOBS,
  PUBLIC_DIR,
  ROBOTS_TXT,
  NO_SIZE_PAIR,
  PIXEL_TOLERANCE,
  isBinaryOutput,
  brandMain,
  buildAssets,
  cliMain,
  lockProblems,
  lockText,
  manifestProblems,
  packIco,
  sameOutput,
  samePixels,
  sha256,
  sized,
  unpackIco,
} from "./build-brand-assets.ts";
import { imageSize } from "./image-size.ts";

const encode = (value: string): Uint8Array => new TextEncoder().encode(value);
const quiet = (): void => {};

/** The shipped manifest with one change applied, for the cases a valid manifest cannot show. */
function mutated(change: (draft: Record<string, unknown>) => void): unknown {
  const draft: unknown = JSON.parse(MANIFEST_JSON);
  if (!isRecord(draft)) throw new Error("the manifest constant is not an object");
  change(draft);
  return draft;
}

const u32be = (value: number): number[] => [
  value >>> 24,
  (value >>> 16) & 255,
  (value >>> 8) & 255,
  value & 255,
];

/** A PNG header of the given size followed by arbitrary payload bytes (enough for `imageSize`). */
function fakePng(width: number, height: number, payload: Uint8Array): Uint8Array {
  const header = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...u32be(13)];
  const ihdr = [...encode("IHDR"), ...u32be(width), ...u32be(height)];
  return Uint8Array.from([...header, ...ihdr, ...payload]);
}

/** A fake renderer: the "PNG" is a real header of the requested size plus the SVG text, so output depends on the master. */
function fakeRasteriser(difference = 0): Rasteriser & { closed: number; rendered: string[] } {
  const state = {
    closed: 0,
    rendered: [] as string[],
    render(svg: string, size: number, height = size): Promise<Uint8Array> {
      state.rendered.push(`${size}x${height}:${svg}`);
      return Promise.resolve(fakePng(size, height, encode(svg)));
    },
    largestDifference(a: Uint8Array, b: Uint8Array): Promise<number> {
      if (a.length !== b.length) return Promise.resolve(-1);
      return Promise.resolve(sha256(a) === sha256(b) ? 0 : difference);
    },
    close(): Promise<void> {
      state.closed += 1;
      return Promise.resolve();
    },
  };
  return state;
}

const svgFor = (name: string): string => `<svg width="24" height="24"><!--${name}--></svg>`;

async function withProject<T>(run: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), "brand-"));
  try {
    const sources = new Set([
      ...PNG_JOBS.map((job) => job.source),
      ...ICO_JOBS.map((job) => job.source),
      ...COPY_JOBS.map((job) => job.source),
    ]);
    for (const name of sources) {
      await mkdir(join(root, BRAND_DIR), { recursive: true });
      await writeFile(join(root, BRAND_DIR, name), svgFor(name));
    }
    await writeFile(join(root, BRAND_DIR, "notes.txt"), "not a master");
    return await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

describe("packIco and unpackIco", () => {
  const pngs = [encode("one"), encode("second"), encode("3")];

  test("pack three images and read the directory and the images back", () => {
    const ico = packIco([
      { size: 16, png: pngs[0] ?? new Uint8Array() },
      { size: 32, png: pngs[1] ?? new Uint8Array() },
      { size: 48, png: pngs[2] ?? new Uint8Array() },
    ]);
    expect(imageSize(ico)?.sizes).toEqual([
      { width: 16, height: 16 },
      { width: 32, height: 32 },
      { width: 48, height: 48 },
    ]);
    expect(unpackIco(ico)).toEqual(pngs);
  });
});

describe("sized", () => {
  test("sets the root size, square or not, and throws when the master has no size pair", () => {
    expect(sized('<svg width="24" height="24"><rect width="3" height="3"/></svg>', 192)).toBe(
      '<svg width="192" height="192"><rect width="3" height="3"/></svg>',
    );
    expect(sized('<svg width="16.5" height="16.5"/>', 32)).toBe('<svg width="32" height="32"/>');
    expect(sized('<svg width="24" height="24"/>', 600, 315)).toBe(
      '<svg width="600" height="315"/>',
    );
    expect(() => sized('<svg viewBox="0 0 24 24"/>', 64)).toThrow(NO_SIZE_PAIR);
  });
});

describe("buildAssets", () => {
  test("renders every job at its size from its master and adds the text files", async () => {
    const rasteriser = fakeRasteriser();
    const files = await buildAssets(rasteriser, (name) => Promise.resolve(svgFor(name)));
    expect(new Set(files.keys())).toEqual(
      new Set([
        "apple-touch-icon.png",
        "favicon.ico",
        "favicon.svg",
        "icons/icon-192.png",
        "icons/icon-512.png",
        "icons/icon-maskable-192.png",
        "icons/icon-maskable-512.png",
        "icons/icon-monochrome-512.png",
        "manifest.webmanifest",
        "og/og-default.png",
        "robots.txt",
      ]),
    );
    expect(new TextDecoder().decode(files.get("manifest.webmanifest"))).toBe(MANIFEST_JSON);
    expect(new TextDecoder().decode(files.get("robots.txt"))).toBe(ROBOTS_TXT);
    expect(new TextDecoder().decode(files.get("favicon.svg"))).toBe(svgFor("favicon.svg"));
    expect(rasteriser.rendered).toContain(`180x180:${sized(svgFor("apple-touch-icon.svg"), 180)}`);
    // The share image is the one non-square job: drawn at 1200 x 630, validated at that size.
    expect(rasteriser.rendered).toContain(`1200x630:${sized(svgFor("og-default.svg"), 1200, 630)}`);
    expect(imageSize(files.get("og/og-default.png") ?? new Uint8Array())?.sizes).toEqual([
      { width: 1200, height: 630 },
    ]);
    expect(rasteriser.rendered).toHaveLength(PNG_JOBS.length + ICO_JOBS.length);
    const ico = files.get("favicon.ico") ?? new Uint8Array();
    expect(imageSize(ico)?.sizes.map((size) => size.width)).toEqual([16, 32, 48]);
    expect((unpackIco(ico) ?? []).map((png) => imageSize(png)?.sizes[0]?.width)).toEqual([
      16, 32, 48,
    ]);
  });

  test("fails when the rasteriser returns a PNG of the wrong size or shape", async () => {
    const wrong = {
      ...fakeRasteriser(),
      render: () => Promise.resolve(fakePng(10, 10, encode("x"))),
    };
    await expectRejection(
      buildAssets(wrong, (name) => Promise.resolve(svgFor(name))),
      "apple-touch-icon.png was not rendered as a 180x180 PNG",
    );
    // A square 1200x1200 for the share image is as wrong as a wrong size: the 1200x630 shape is checked.
    const squareShare = {
      ...fakeRasteriser(),
      render: (svg: string, size: number, height = size) =>
        Promise.resolve(fakePng(size, height === 630 ? size : height, encode(svg))),
    };
    await expectRejection(
      buildAssets(squareShare, (name) => Promise.resolve(svgFor(name))),
      "og/og-default.png was not rendered as a 1200x630 PNG",
    );
  });
});

describe("robots.txt", () => {
  test("planning#335 allows every crawler and names no sitemap, as the site has none", () => {
    expect(ROBOTS_TXT).toBe("User-agent: *\nAllow: /\n");
  });
});

describe("the manifest", () => {
  test("the shipped manifest is valid and parses back to the constant", () => {
    expect(manifestProblems(JSON.parse(MANIFEST_JSON))).toEqual([]);
    expect(JSON.parse(MANIFEST_JSON)).toEqual(MANIFEST);
  });

  test("rejects missing required members, bad colours and a non-standalone display", () => {
    const problems = manifestProblems(
      mutated((draft) => {
        delete draft["name"];
        draft["theme_color"] = "teal";
        draft["background_color"] = 5;
        draft["display"] = "browser";
      }),
    );
    expect(problems).toEqual([
      "name is missing",
      "theme_color is not a #RRGGBB colour",
      "background_color is not a #RRGGBB colour",
      "display is not standalone",
    ]);
  });

  test("rejects a service worker member, and allows the offline claim in one sentence of the description only", () => {
    const CLAIM = "manifest makes an offline claim other than its description sentence";
    expect(
      manifestProblems(mutated((draft) => (draft["serviceworker"] = { src: "/sw.js" }))),
    ).toContain("manifest names a service worker (METRO-106)");
    // Any other wording of the claim, a second mention, or the word in another member still fails.
    expect(
      manifestProblems(mutated((draft) => (draft["description"] = "Works Offline"))),
    ).toContain(CLAIM);
    expect(
      manifestProblems(
        mutated((draft) => (draft["description"] = `${MANIFEST_OFFLINE_CLAIM} Works offline.`)),
      ),
    ).toContain(CLAIM);
    expect(manifestProblems(mutated((draft) => (draft["name"] = "Offline Metro")))).toContain(
      CLAIM,
    );
    expect(manifestProblems(mutated((draft) => (draft["description"] = 7)))).not.toContain(CLAIM);
  });

  test("rejects bad icons: path, shape, type, purpose and the missing required ones", () => {
    const problems = manifestProblems(
      mutated((draft) => {
        draft["icons"] = [
          { src: "icons/a.png", sizes: "192x96", type: "image/webp", purpose: "any maskable" },
          { src: "/icons/b.png", sizes: "big", type: "image/png" },
        ];
      }),
    );
    expect(problems).toEqual([
      "icon src is not a root path",
      "icon icons/a.png sizes is not square",
      "icon icons/a.png is not image/png",
      "icon icons/a.png purpose is not exactly one of any, maskable, monochrome",
      "icon /icons/b.png sizes is not square",
      "icon /icons/b.png purpose is not exactly one of any, maskable, monochrome",
      "no any icon at 192x192",
      "no any icon at 512x512",
      "no maskable icon at 192x192",
      "no maskable icon at 512x512",
      "no monochrome icon at 512x512",
    ]);
  });

  test("planning#303 the manifest has a narrow and a wide screenshot, each labelled", () => {
    expect(MANIFEST.screenshots.map(({ form_factor, sizes }) => `${form_factor} ${sizes}`)).toEqual(
      ["narrow 390x844", "wide 1280x800"],
    );
    for (const shot of MANIFEST.screenshots) expect(shot.label).not.toBe("");
  });

  test("planning#303 rejects screenshots Chrome's richer install UI would skip, and requires both form factors", () => {
    const problems = manifestProblems(
      mutated((draft) => {
        draft["screenshots"] = [
          { src: "s/a.webp", sizes: "300x900", type: "image/webp", form_factor: "tall", label: "" },
          {
            src: "/s/b.png",
            sizes: "4000x2000",
            type: "image/png",
            form_factor: "narrow",
            label: "B",
          },
        ];
      }),
    );
    expect(problems).toEqual([
      "screenshot src is not a root path",
      "screenshot s/a.webp is not image/png or image/jpeg",
      "screenshot s/a.webp sizes is not within 320 to 3840 px with sides at most 2.3 apart",
      "screenshot s/a.webp form_factor is not narrow or wide",
      "screenshot s/a.webp has no label",
      "screenshot /s/b.png sizes is not within 320 to 3840 px with sides at most 2.3 apart",
      "no narrow screenshot",
      "no wide screenshot",
    ]);
    expect(manifestProblems(mutated((draft) => delete draft["screenshots"]))).toEqual([
      "no narrow screenshot",
      "no wide screenshot",
    ]);
  });

  test("planning#303 rejects two screenshots of one form factor with different aspect ratios", () => {
    const problems = manifestProblems(
      mutated((draft) => {
        draft["screenshots"] = [
          ...MANIFEST.screenshots,
          {
            src: "/s/c.png",
            sizes: "400x800",
            type: "image/png",
            form_factor: "narrow",
            label: "C",
          },
        ];
      }),
    );
    expect(problems).toEqual(["narrow screenshots differ in aspect ratio"]);
  });

  test("planning#304 rejects a screenshot whose sides fit but are more than 2.3 apart", () => {
    const problems = manifestProblems(
      mutated((draft) => {
        draft["screenshots"] = [
          ...MANIFEST.screenshots,
          {
            src: "/s/d.png",
            sizes: "320x800",
            type: "image/png",
            form_factor: "narrow",
            label: "D",
          },
        ];
      }),
    );
    expect(problems).toEqual([
      "screenshot /s/d.png sizes is not within 320 to 3840 px with sides at most 2.3 apart",
    ]);
  });

  test("planning#304 reports a non-object entry in icons or screenshots instead of dropping it", () => {
    const problems = manifestProblems(
      mutated((draft) => {
        draft["icons"] = [...MANIFEST.icons, "/icons/x.png"];
        draft["screenshots"] = [null, ...MANIFEST.screenshots];
      }),
    );
    expect(problems).toEqual(["icons[5] is not an object", "screenshots[0] is not an object"]);
  });
});

describe("the lock", () => {
  const sources = new Map([["a.svg", encode("a")]]);
  const outputs = new Map([
    ["robots.txt", encode("b")],
    ["icons/icon.png", encode("binary one")],
    ["favicon.ico", encode("binary two")],
  ]);

  test("hashes masters and text outputs only, sorted by name, and agrees with itself", () => {
    const lock = lockText(sources, outputs);
    expect(JSON.parse(lock)).toEqual({
      sources: { "a.svg": sha256(encode("a")) },
      outputs: { "robots.txt": sha256(encode("b")) },
    });
    expect(lockProblems(lock, sources, outputs)).toEqual([]);
    expect([
      isBinaryOutput("x/a.png"),
      isBinaryOutput("favicon.ico"),
      isBinaryOutput("a.svg"),
    ]).toEqual([true, true, false]);
  });

  test("does not read binary outputs, so a re-encoded PNG or ICO does not touch the lock", () => {
    const lock = lockText(sources, outputs);
    const reencoded = new Map(outputs);
    reencoded.set("icons/icon.png", encode("same pixels, other bytes"));
    reencoded.delete("favicon.ico");
    expect(lockProblems(lock, sources, reencoded)).toEqual([]);
  });

  test("reports an edited master, an edited text output, an added and a removed text file", () => {
    const lock = lockText(sources, outputs);
    const problems = lockProblems(
      lock,
      new Map([["a.svg", encode("edited")]]),
      new Map([["extra.svg", encode("x")]]),
    );
    expect(problems).toEqual([
      "sources/a.svg differs from assets.lock.json",
      "outputs/robots.txt differs from assets.lock.json",
      "outputs/extra.svg differs from assets.lock.json",
    ]);
  });
});

describe("pixel comparison", () => {
  test("samePixels accepts a difference up to the tolerance and rejects more or a size change", async () => {
    const a = encode("aaaa");
    expect(PIXEL_TOLERANCE).toBe(1);
    expect(await samePixels(fakeRasteriser(0), a, encode("aaaa"))).toBe(true);
    expect(await samePixels(fakeRasteriser(PIXEL_TOLERANCE), a, encode("bbbb"))).toBe(true);
    expect(await samePixels(fakeRasteriser(PIXEL_TOLERANCE + 1), a, encode("bbbb"))).toBe(false);
    expect(await samePixels(fakeRasteriser(0), a, encode("bb"))).toBe(false);
  });

  test("sameOutput compares text by bytes, PNG by pixels and ICO image by image", async () => {
    const rasteriser = fakeRasteriser(3);
    expect(await sameOutput(rasteriser, "robots.txt", encode("x"), null)).toBe(false);
    expect(await sameOutput(rasteriser, "robots.txt", encode("x"), encode("y"))).toBe(false);
    expect(await sameOutput(rasteriser, "a.png", encode("x"), encode("y"))).toBe(false);
    const ico = (...names: string[]) =>
      packIco(names.map((name, index) => ({ size: 16 + index, png: encode(name) })));
    expect(await sameOutput(rasteriser, "a.ico", ico("one", "two"), ico("one", "two"))).toBe(true);
    expect(await sameOutput(rasteriser, "a.ico", ico("one", "two"), ico("one", "xxx"))).toBe(false);
    expect(await sameOutput(rasteriser, "a.ico", ico("one", "two"), ico("one"))).toBe(false);
    expect(await sameOutput(rasteriser, "a.ico", ico("one"), encode("junk"))).toBe(false);
  });
});

describe("brandMain", () => {
  test("--write creates the files and the lock, and --check then passes", async () => {
    await withProject(async (root) => {
      const lines: string[] = [];
      const deps = { root, rasteriser: fakeRasteriser(), log: (line: string) => lines.push(line) };
      expect(await brandMain(["--write"], deps)).toBe(0);
      expect(lines).toEqual([`Wrote 11 files to ${PUBLIC_DIR} and ${LOCK_FILE}`]);
      expect(imageSize(await readFile(join(root, PUBLIC_DIR, "favicon.ico")))?.format).toBe("ico");
      lines.length = 0;
      expect(await brandMain(["--check"], deps)).toBe(0);
      expect(lines).toEqual(["11 generated files match the masters"]);
    });
  });

  test("--check fails on an edited output, an edited master and a missing file", async () => {
    await withProject(async (root) => {
      const deps = { root, rasteriser: fakeRasteriser(), log: quiet };
      await brandMain(["--write"], deps);
      await writeFile(join(root, PUBLIC_DIR, "robots.txt"), "edited");
      await writeFile(join(root, BRAND_DIR, "app-icon.svg"), svgFor("changed"));
      await rm(join(root, PUBLIC_DIR, "favicon.ico"));
      const lines: string[] = [];
      expect(await brandMain(["--check"], { ...deps, log: (line) => lines.push(line) })).toBe(1);
      expect(lines).toContain(`${PUBLIC_DIR}/robots.txt differs from the regenerated output`);
      expect(lines).toContain(`${PUBLIC_DIR}/favicon.ico differs from the regenerated output`);
      expect(lines).toContain(
        `${PUBLIC_DIR}/icons/icon-192.png differs from the regenerated output`,
      );
      expect(lines).toContain("sources/app-icon.svg differs from assets.lock.json");
    });
  });

  test("--check fails closed when the lock is missing", async () => {
    await withProject(async (root) => {
      const deps = { root, rasteriser: fakeRasteriser(), log: quiet };
      await brandMain(["--write"], deps);
      await rm(join(root, BRAND_DIR, LOCK_FILE));
      const lines: string[] = [];
      expect(await brandMain(["--check"], { ...deps, log: (line) => lines.push(line) })).toBe(1);
      expect(lines).toEqual(["assets.lock.json is not valid JSON"]);
    });
  });

  test("cliMain closes the rasteriser even when the run throws", async () => {
    const rasteriser = fakeRasteriser();
    const run = cliMain(["--check"], () => Promise.resolve(rasteriser), {
      root: join(tmpdir(), "brand-does-not-exist"),
      log: quiet,
    });
    await expectRejection(run, "ENOENT");
    expect(rasteriser.closed).toBe(1);
  });
});
