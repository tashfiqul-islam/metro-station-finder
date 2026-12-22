# GitHub security settings

`scripts/release/github-settings.ts` compares the live repository settings with its manifest `EXPECTED_SETTINGS`. It makes read-only `gh api` GET calls and prints `PASS`, `FAIL` or `INFO` per item; any `FAIL` exits non-zero. It is not a CI job: the workflow token cannot read administration settings.

```powershell
gh auth status
mise exec -- bun run github:settings -- check tashfiqul-islam/metro-station-finder
```

Use the repository admin's `gh` login.

| Item                             | Expected                                               |
| -------------------------------- | ------------------------------------------------------ |
| Actions SHA pinning              | required                                               |
| Code scanning default setup      | off (the advanced setup in `codeql.yml` owns scanning) |
| Code scanning analysis           | newest CodeQL analysis on `main` at most 8 days old    |
| Secret scanning, push protection | enabled                                                |
| Private vulnerability reporting  | enabled ([SECURITY.md](../../SECURITY.md))             |
| Immutable releases               | enabled                                                |
| Vulnerability alerts             | enabled                                                |
| Dependabot security updates      | reported only (`INFO`)                                 |

An unreadable setting is a `FAIL` quoting the `gh` status line, never a guess.

## Fixing a FAIL (owner, repository Settings)

- Actions, General: require actions pinned to a full commit SHA.
- Advanced Security: secret scanning and push protection on; code scanning default setup off (never apply GitHub's suggested CodeQL template: it targets `master` and pins by tag); private vulnerability reporting on; Dependabot alerts on.
- General, Releases: immutable releases on. A published tag and its assets are then locked: a bad release needs a new version number, and a draft's target must be checked before publishing.
- Re-run the check and confirm no `FAIL`.
