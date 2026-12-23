import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";

/**
 * planning#340: runs `cloudflare-token-check.sh` against a stub `curl` on PATH. The stub records its argv and the
 * header it read on stdin, answers the account endpoint with ACCOUNT_CODE and the user endpoint with 200, and
 * writes BODY as the response.
 *
 * planning#342: every case starts at once in `beforeAll`, each in its own folder with its own stub and environment,
 * and each test awaits and checks its own run. Run one after another they took over 10 seconds on Windows, where each
 * case starts several Git Bash processes.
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
 * on PATH may be WSL's, which cannot, so Git Bash is tried next. With neither, the suite fails: it never skips silently.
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
if [[ $url == */accounts/* ]]; then printf '%s' "$ACCOUNT_CODE"; else printf '%s' "$USER_CODE"; fi
`;

const day = 86_400_000;
const iso = (offset: number): string =>
  new Date(Date.now() + offset).toISOString().replace(/\.\d+Z$/u, "Z");
const body = (result: Record<string, string>): string => JSON.stringify({ success: true, result });
const ACCOUNT = "0123456789abcdef0123456789abcdef";
const ACCOUNT_URL = `/client/v4/accounts/${ACCOUNT}/tokens/verify`;
const USER_URL = "/client/v4/user/tokens/verify";
/** Half a day past a whole day count, so the script's floor gives one answer however long the run takes. */
const hour = day / 24;
const FAR = body({ status: "active", expires_on: iso(60 * day + 12 * hour) });

interface Case {
  readonly name: string;
  readonly response?: string;
  readonly accountCode?: string;
  readonly userCode?: string;
  readonly env?: Record<string, string>;
  readonly exitCode: number;
  readonly message: RegExp;
  /** The verify URLs curl was asked for, in order. */
  readonly urls: readonly string[];
}

const CASES: readonly Case[] = [
  {
    name: "active, far from expiry",
    response: FAR,
    exitCode: 0,
    message: /active and expires in 60 days \(/u,
    urls: [ACCOUNT_URL],
  },
  {
    name: "active, expiring within 14 days",
    response: body({ status: "active", expires_on: iso(3 * day + 12 * hour) }),
    exitCode: 1,
    message: /expires in 3 days .*within 14 days; rotate it now/u,
    urls: [ACCOUNT_URL],
  },
  {
    // The rule is `remaining <= 14 days`: an hour inside the window fails, half a day outside it passes.
    name: "an hour inside the 14-day window fails",
    response: body({ status: "active", expires_on: iso(14 * day - hour) }),
    exitCode: 1,
    message: /expires in 13 days .*within 14 days; rotate it now/u,
    urls: [ACCOUNT_URL],
  },
  {
    name: "half a day outside the 14-day window passes",
    response: body({ status: "active", expires_on: iso(14 * day + 12 * hour) }),
    exitCode: 0,
    message: /active and expires in 14 days \(/u,
    urls: [ACCOUNT_URL],
  },
  {
    name: "active, no expiry",
    response: body({ status: "active" }),
    exitCode: 0,
    message: /has no expiry date/u,
    urls: [ACCOUNT_URL],
  },
  {
    name: "disabled",
    response: body({ status: "disabled" }),
    exitCode: 1,
    message: /status is "disabled", not "active"/u,
    urls: [ACCOUNT_URL],
  },
  {
    name: "expired",
    response: body({ status: "expired" }),
    exitCode: 1,
    message: /status is "expired", not "active"/u,
    urls: [ACCOUNT_URL],
  },
  {
    name: "not yet valid",
    response: body({ status: "active", not_before: iso(2 * day), expires_on: iso(60 * day) }),
    exitCode: 1,
    message: /not valid until \d{4}-/u,
    urls: [ACCOUNT_URL],
  },
  {
    name: "403 falls back to the user endpoint",
    response: FAR,
    accountCode: "403",
    exitCode: 0,
    message: /active and expires in 60 days \(/u,
    urls: [ACCOUNT_URL, USER_URL],
  },
  {
    name: "401, then the user endpoint fails too",
    response: "x",
    accountCode: "401",
    userCode: "403",
    exitCode: 1,
    message: /HTTP 401 from the account endpoint and HTTP 403 from the user endpoint/u,
    urls: [ACCOUNT_URL, USER_URL],
  },
  {
    name: "HTTP 500",
    response: "x",
    accountCode: "500",
    exitCode: 1,
    message: /failed with HTTP 500\./u,
    urls: [ACCOUNT_URL],
  },
  {
    name: "a bad date",
    response: body({ status: "active", expires_on: "garbage" }),
    exitCode: 1,
    message: /expires_on that is not a date/u,
    urls: [ACCOUNT_URL],
  },
  {
    name: "not JSON",
    response: "not json",
    exitCode: 1,
    message: /status is unexpected, not "active"/u,
    urls: [ACCOUNT_URL],
  },
  {
    name: "missing token",
    env: { CLOUDFLARE_API_TOKEN: "" },
    exitCode: 1,
    message: /CLOUDFLARE_API_TOKEN is required/u,
    urls: [],
  },
  {
    name: "blank token",
    env: { CLOUDFLARE_API_TOKEN: " \n" },
    exitCode: 1,
    message: /CLOUDFLARE_API_TOKEN is required/u,
    urls: [],
  },
  {
    name: "missing account id",
    env: { CLOUDFLARE_ACCOUNT_ID: "" },
    exitCode: 1,
    message: /CLOUDFLARE_ACCOUNT_ID is required/u,
    urls: [],
  },
  {
    name: "an account id that is not 32 hex characters",
    env: { CLOUDFLARE_ACCOUNT_ID: "abc/../user" },
    exitCode: 1,
    message: /CLOUDFLARE_ACCOUNT_ID must be a 32-character hex account id\./u,
    urls: [],
  },
];

interface Run {
  readonly dir: string;
  readonly exitCode: number;
  readonly output: string;
}

/** Starts one case in its own folder under `root`; the stub and every input file live only there. */
async function runCase(root: string, index: number, kase: Case): Promise<Run> {
  const { response = "", accountCode = "200", userCode = "200", env = {} } = kase;
  const dir = join(root, String(index));
  mkdirSync(dir);
  writeFileSync(join(dir, "curl"), STUB, { mode: 0o755 });
  writeFileSync(join(dir, "argv"), "");
  writeFileSync(join(dir, "stdin"), "");
  const child = Bun.spawn([bash ?? "bash", SCRIPT], {
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      PATH: pathFor(bash ?? "bash", dir),
      STUB_DIR: dir,
      ACCOUNT_CODE: accountCode,
      USER_CODE: userCode,
      BODY: response,
      CLOUDFLARE_API_TOKEN: `${TOKEN}\n`,
      CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
      ...env,
    },
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { dir, exitCode, output: `${stdout}${stderr}` };
}

describe("cloudflare-token-check.sh with a stub curl (METRO-33, METRO-174)", () => {
  let root = "";
  /** One run per case, at the case's index in CASES. */
  const runs: Promise<Run>[] = [];
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "token-check-"));
    CASES.forEach((kase, index) => {
      const run = runCase(root, index, kase);
      run.catch(() => null); // awaited by its own test; this only stops an unhandled-rejection report first
      runs[index] = run;
    });
  });
  afterAll(async () => {
    await Promise.allSettled(runs);
    rmSync(root, { recursive: true, force: true });
  });

  test("a bash with jq, mktemp and date is available", () => {
    // Never skip silently: this suite is the only proof of the token check (planning#340).
    expect(
      bash,
      "no usable bash: install Git for Windows (Git Bash) and jq (mise), or bash and jq on POSIX",
    ).not.toBeNull();
  });

  // Every case starts at once, so one can wait behind the others: allow far more than the ~2 s suite time on Windows.
  test.each(CASES.map((kase, index) => [kase.name, index] as const))(
    "%s",
    async (name, index) => {
      const kase = CASES[index];
      const run = runs[index];
      if (kase === undefined || run === undefined) throw new Error(`No run started for "${name}"`);
      const { exitCode, message, urls } = kase;
      const { dir, exitCode: actual, output } = await run;
      expect(actual, output).toBe(exitCode);
      expect(output).toMatch(message);
      // The token reaches curl only on stdin, trimmed, and is never printed or put on a command line.
      const argv = readFileSync(join(dir, "argv"), "utf8");
      expect(output).not.toContain(TOKEN);
      expect(argv).not.toContain(TOKEN);
      expect(readFileSync(join(dir, "stdin"), "utf8")).toBe(
        `Authorization: Bearer ${TOKEN}\n`.repeat(urls.length),
      );
      expect([...(argv.match(/\/client\/v4\/\S+/gu) ?? [])]).toEqual([...urls]);
    },
    30_000,
  );
});
