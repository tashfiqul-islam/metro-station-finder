/**
 * planning#311: no component stylesheet (`apps/web/src/styles/components/*.css`) and no icon shape
 * (`apps/web/src/icons/shapes/*.ts`) may be reachable from no import. Knip does not read CSS and leaves the icon shapes
 * out of its production set, so dead UI assets piled up unnoticed (`bike.ts`, `trip-opts.css`, planning#310).
 *
 * The graph starts at the web app's entries and follows what the build follows: TypeScript `import` and `export ...
 * from`, `import("…")` with a literal specifier, and CSS `@import`, by relative specifier with any query removed.
 * `import type` is erased at build, so it reaches nothing, and neither do comments or modules only tests or other
 * unreachable modules import. `import.meta.glob` in a reachable module is a finding: the gate cannot expand the
 * pattern, so it fails closed instead of guessing. Tests are not reachable, so `Icon.test.tsx`'s glob counts for nothing.
 */

import { posix } from "node:path";

/** The web app's entries, as in `knip.json`: the page, the offline worker and the build-time prerender. */
export const ENTRIES: readonly string[] = [
  "apps/web/src/main.tsx",
  "apps/web/src/sw/sw.ts",
  "apps/web/src/prerender.tsx",
];

const CHECKED =
  /^apps\/web\/src\/(?:styles\/components\/[^/]+\.css|icons\/shapes\/[^/]+(?<!\.test)\.ts)$/u;

const TS_IMPORT =
  /\bimport\s*\(\s*["']([^"']+)["']|\b(?:import|export)\s+(?!type\s)(?:[^"';]*?\sfrom\s*)?["']([^"']+)["']/gu;
const CSS_IMPORT = /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)/gu;

// shortcut: a `//` comment is removed only when it starts its line; one after code on the same line still counts as an
// import. Upgrade to a real tokenizer if such a comment ever hides an orphan.
const withoutComments = (text: string): string =>
  text.replaceAll(/\/\*[\s\S]*?\*\//gu, "").replaceAll(/^\s*\/\/.*$/gmu, "");

function specifiers(file: string, text: string): string[] {
  const pattern = file.endsWith(".css") ? CSS_IMPORT : TS_IMPORT;
  return [...withoutComments(text).matchAll(pattern)].map((match) => match[1] ?? match[2] ?? "");
}

/** The file a relative specifier names, trying the extensions TypeScript resolves; null for a package or an asset. */
function resolve(
  files: Readonly<Record<string, string>>,
  from: string,
  specifier: string,
): string | null {
  if (!/^\.{1,2}\//u.test(specifier)) return null;
  const base = posix.join(posix.dirname(from), specifier.replace(/\?.*$/u, ""));
  return (
    [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find(
      (candidate) => candidate in files,
    ) ?? null
  );
}

/** Findings over a set of files (repository path with forward slashes, to its text); empty means none is an orphan. */
export function orphanAssets(
  files: Readonly<Record<string, string>>,
  entries: readonly string[] = ENTRIES,
): string[] {
  const problems: string[] = [];
  const reached = new Set<string>();
  const queue = entries.filter((entry) => {
    if (entry in files) return true;
    problems.push(`${entry}: entry is missing`);
    return false;
  });
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    if (reached.has(file)) continue;
    reached.add(file);
    const text = files[file] ?? "";
    if (/\bimport\.meta\.glob\b/u.test(withoutComments(text)))
      problems.push(`${file}: uses import.meta.glob, which this gate cannot follow`);
    for (const specifier of specifiers(file, text)) {
      const target = resolve(files, file, specifier);
      if (target !== null) queue.push(target);
    }
  }
  const orphans = Object.keys(files).filter((file) => CHECKED.test(file) && !reached.has(file));
  orphans.sort((a, b) => a.localeCompare(b));
  return [...problems, ...orphans.map((file) => `${file}: reachable from no import`)];
}
