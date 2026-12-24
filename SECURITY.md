# Security policy

Metro Station Finder finds the nearest Dhaka MRT Line 6 station and quotes fares. It is a React single-page app and a small Hono API, served together by one Cloudflare Worker. One person maintains it. This page says how to report a problem, what is in scope, and what to expect.

- [Report a vulnerability](#report-a-vulnerability)
- [Supported versions](#supported-versions)
- [Scope](#scope)
- [What to expect](#what-to-expect)
- [Disclosure and safe harbour](#disclosure-and-safe-harbour)

## Report a vulnerability

Report it privately. Don't open a public issue, discussion or pull request for it.

1. Open **[Report a vulnerability](https://github.com/tashfiqul-islam/metro-station-finder/security/advisories/new)** (GitHub private vulnerability reporting). Only the maintainer and you can read the report.
2. Include:
   - what an attacker can do, and to whom;
   - the steps to reproduce it, as short as you can make them;
   - where you saw it: the live site, the commit SHA on `main` or the preview URL;
   - your browser and OS, if the problem is in the page.

Never put these in a report, a screenshot or a log, even your own:

- a real position, home or work address, or a screenshot of the map showing where you are. Use a made-up point or a station instead;
- API keys, tokens, cookies or credentials of any kind, including the Google Maps key. Say where you found a key, not what it is.

Conduct reports use the same private reporting, with a title that starts with "Conduct:" ([Code of Conduct](CODE_OF_CONDUCT.md)). They are never published.

## Supported versions

| Version                                         | Fixes |
| ----------------------------------------------- | ----- |
| The live site, the latest release and `main`    | Yes   |
| Earlier releases since `v1.0.0`                 | No    |
| `legacy-master` and releases `v0.0.1`, `v0.0.2` | No    |

A fix ships as a new release to [metro-station-finder.com](https://metro-station-finder.com). Pull requests from this repository get a temporary preview deployment, which is in scope too.

## Scope

**In scope:**

- The web app (`apps/web/`): the page, its service worker, and the headers and Content Security Policy it is served with.
- The Worker API (`apps/api/`): every `/api/*` route and its headers.
- How the app handles your position. The position must go to Google only, in route requests; it must never reach our Worker, a URL, storage or a log ([ADR-0009](docs/adr/0009-maps-provider-design.md)). Any path that breaks this is a vulnerability.
- The Google Maps key's restrictions. The key is public by design, because the browser calls Google directly, and it is restricted to this app's referrers. A way to use it from a web page on another site is in scope. A client outside a browser can send any `Referer` header it likes, so a script that copies the key can get past the referrer restriction: that is a known limit of referrer restrictions and is out of scope. It is why the key is also restricted to the Maps APIs the app calls, and why the Google project has daily quota caps.
- This repository's CI, deploy workflows and supply chain.

**Out of scope:**

- Google Maps Platform itself, and abuse of Google's services or quota. Report Google issues to Google.
- Cloudflare's platform. Report it to Cloudflare.
- The legacy app on `legacy-master`.
- Denial of service by volume, and findings that need control of the victim's device, browser or account.
- Scanner output with no working impact on this app.

How the project handles secrets, location and headers is in [security guidance](docs/agents/security.md). The scans that run here are in [quality gates](docs/agents/quality-gates.md). A passing scan is not a security clearance.

## What to expect

These are aims, not guarantees: one person reads every report, in their own time.

| Step        | Aim                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------- |
| Acknowledge | Within 7 days, on the advisory.                                                                   |
| Assess      | Within 14 days: confirmed or not, and how serious.                                                |
| Fix         | As soon as the maintainer can, in the advisory's private fork, with a test that fails without it. |
| Publish     | The advisory is published after the fix is on `main`, with a CVE where one applies.               |
| Credit      | You are credited in the advisory, unless you'd rather not be named.                               |

If you hear nothing in 14 days, add a comment to the advisory.

## Disclosure and safe harbour

Please give the fix a chance to land before you share details. The default is 90 days from your report, or the day the fix is published if that is sooner. We can agree a different date on the advisory.

If you make a good-faith effort to follow this policy, the maintainer will consider your research authorised and will not take legal action against you. Good faith means you:

- test against your own local copy (`bun run dev` needs no account or secrets), and touch a preview deployment only as far as you need to show the problem. Testing the live site is not covered, but a problem you notice there in normal use is welcome as a report;
- never access, keep or share anyone else's data or position;
- never run up Google or Cloudflare quota or cost on purpose;
- stop and report as soon as you find a problem.

This promise is the maintainer's only. It cannot bind Google, Cloudflare or anyone else.
