import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";

/**
 * planning#340: runs `cloudflare-token-check.sh` against a stub `curl` on PATH. The stub records its argv and the
 * header it read on stdin, answers the account endpoint with ACCOUNT_CODE and the user endpoint with 200, and
 * writes BODY as the response.
 */
const TOKEN = "stub-secret-token-value";
/** Forward slashes: Git Bash on Windows reads them, and backslashes would be escapes. */
const slash = (path: string): string => path.replaceAll("\\", "/");
const SCRIPT = slash(resolve("scripts/release/cloudflare-token-check.sh"));

/** PATH for the script: `first`, then bash's own folder (Git Bash's coreutils live beside it), then the caller's PATH. */
const pathFor = (bash: string, first: string): string =>
  [first, dirname(bash), process.env["PATH"] ?? ""].join(delimiter);

/**
 * A bash that can run the script: it reads a Windows path and finds jq, mktemp and date. On Windows the first `bash`
 * on PATH may be WSL's, which cannot, so Git Bash is tried next; with neither the suite skips rather than failing for
 * the wrong reason.
 */
function usableBash(): string | null {
  const candidates = [Bun.which("bash"), "C:/Program Files/Git/usr/bin/bash.exe"];
  const dir = mkdtempSync(join(tmpdir(), "token-check-probe-"));
  try {
    writeFileSync(join(dir, "probe.sh"), "command -v jq mktemp date >/dev/null && echo ok\n");
    return (
      candidates.find(
        (bash): bash is string =>
          bash !== null &&
          existsSync(bash) &&
          Bun.spawnSync([bash, slash(join(dir, "probe.sh"))], {
            env: { ...process.env, PATH: pathFor(bash, dir) },
          })
            .stdout.toString()
            .trim() === "ok",
      ) ?? null
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const bash = usableBash();

const STUB = `#!/usr/bin/env bash
out=""; url=""
printf '%s\\n' "$*" >> "$STUB_DIR/argv"
cat >> "$STUB_DIR/stdin"
while [[ $# -gt 0 ]]; do
  case $1 in
    --output) out=$2; shift 2 ;;
    --max-time | --header | --write-out) shift 2 ;;
    --*) shift ;;
    *) url=$1; shift ;;
  esac
done
printf '%s' "$BODY" > "$out"
if [[ $url == */accounts/* ]]; then printf '%s' "$ACCOUNT_CODE"; else printf 200; fi
`;

const day = 86_400_000;
const iso = (offset: number): string =>
  new Date(Date.now() + offset).toISOString().replace(/\.\d+Z$/u, "Z");
const body = (result: Record<string, string>): string => JSON.stringify({ success: true, result });

const CASES: [string, string, string, number, RegExp][] = [
  [
    "active, far from expiry",
    "200",
    body({ status: "active", expires_on: iso(60 * day) }),
    0,
    /active and expires in 59 days/u,
  ],
  [
    "active, expiring within 14 days",
    "200",
    body({ status: "active", expires_on: iso(3 * day) }),
    1,
    /expires in 2 days .*within 14 days; rotate it now/u,
  ],
  ["active, no expiry", "200", body({ status: "active" }), 0, /has no expiry date/u],
  ["disabled", "200", body({ status: "disabled" }), 1, /status is "disabled", not "active"/u],
  [
    "403 falls back to the user endpoint",
    "403",
    body({ status: "active", expires_on: iso(60 * day) }),
    0,
    /active and expires in 59 days/u,
  ],
  ["HTTP 500", "500", "x", 1, /failed with HTTP 500\./u],
  [
    "a bad date",
    "200",
    body({ status: "active", expires_on: "garbage" }),
    1,
    /expires_on that is not a date/u,
  ],
  ["not JSON", "200", "not json", 1, /status is unexpected, not "active"/u],
];

// Skips only where no usable bash with jq exists; Linux CI and Git Bash with the mise jq on Windows have both.
describe.skipIf(bash === null)(
  "cloudflare-token-check.sh with a stub curl (METRO-33, METRO-174)",
  () => {
    test.each(CASES)("%s", (_name, accountCode, response, exitCode, message) => {
      const dir = mkdtempSync(join(tmpdir(), "token-check-"));
      try {
        writeFileSync(join(dir, "curl"), STUB, { mode: 0o755 });
        const run = Bun.spawnSync([bash ?? "bash", SCRIPT], {
          env: {
            ...process.env,
            PATH: pathFor(bash ?? "bash", dir),
            STUB_DIR: dir,
            ACCOUNT_CODE: accountCode,
            BODY: response,
            CLOUDFLARE_API_TOKEN: `${TOKEN}\n`,
            CLOUDFLARE_ACCOUNT_ID: "0123456789abcdef0123456789abcdef",
          },
        });
        const output = `${run.stdout.toString()}${run.stderr.toString()}`;
        expect(run.exitCode, output).toBe(exitCode);
        expect(output).toMatch(message);
        // The token reaches curl only on stdin, trimmed, and is never printed or put on a command line.
        expect(output).not.toContain(TOKEN);
        const argv = readFileSync(join(dir, "argv"), "utf8");
        expect(argv).not.toContain(TOKEN);
        expect(readFileSync(join(dir, "stdin"), "utf8")).toStartWith(
          `Authorization: Bearer ${TOKEN}\n`,
        );
        // Only a 401 or 403 from the account endpoint falls back to the user endpoint.
        const urls = argv.match(/\/client\/v4\/\S+/gu) ?? [];
        expect(urls).toEqual([
          "/client/v4/accounts/0123456789abcdef0123456789abcdef/tokens/verify",
          ...(accountCode === "403" ? ["/client/v4/user/tokens/verify"] : []),
        ]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  },
);
