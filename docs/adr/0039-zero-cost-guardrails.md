# ADR-0039: Zero-cost guardrails for Google Maps Platform

- Status: Accepted
- Date: 2026-12-16
- Ticket and specification: metro-station-finder/planning#298, no separate specification (the ticket is the scope); rulings on [metro-station-finder/planning#156](https://github.com/metro-station-finder/planning/issues/156)

## Context

The owner's rule, 2026-12-16: Metro must never incur a Google charge, even if someone copies the public browser key. A browser key is public by design ([ADR-0009](0009-maps-provider-design.md), [security](../agents/security.md)); referrer restrictions can be spoofed outside a browser, so the per-project daily quota caps are what actually bound the bill.

On 2026-12-16 the caps were found silently loosened in the console (Autocomplete 175,000, Place Details 125,000, Compute Routes unlimited; owner report on planning#298, not re-read by an agent before the reset) and were reset. ADR-0009 still recorded the older caps (300, 100, 100, 100 and 160) and a route-matrix cost design that never shipped.

Facts used, all read 2026-12-16:

- Web-verified, [Google Maps Platform pricing](https://developers.google.com/maps/billing-and-pricing/pricing) (the page is undated), free monthly usage per SKU: Dynamic Maps 10,000; Dynamic Street View 5,000; Autocomplete Requests 10,000; Autocomplete Session Usage unlimited; Place Details Essentials 10,000, Pro 5,000, Enterprise 1,000, Enterprise + Atmosphere 1,000; Compute Routes Essentials 10,000, Pro 5,000, Enterprise 1,000; Compute Route Matrix Essentials 10,000, Pro 5,000, Enterprise 1,000.
- Web-verified, [Maps JavaScript API usage and billing](https://developers.google.com/maps/documentation/javascript/usage-and-billing): "map loads trigger the Dynamic Maps SKU" and "panoramas trigger the Dynamic Street View SKU". Context7-verified (library `/websites/developers_google_maps_javascript`, same page and the 3D routes page): a Compute Routes request is Essentials for basic features, including `WALKING` without traffic polylines; Pro for `TRAFFIC_AWARE` or `TRAFFIC_AWARE_OPTIMAL`; Enterprise for enterprise features such as two-wheel routing or traffic-coloured polylines (`TRAFFIC_ON_POLYLINE` with `speedPaths`).
- Web-verified, [Cloud Billing spend cap budgets](https://docs.cloud.google.com/billing/docs/how-to/budgets-spend-caps): spend caps "are available for" the Gemini API, Gemini Enterprise Agent Platform, Cloud Run and Cloud Run functions only, and "the enforcement of spend caps isn't instant and any cost overages are billed as normal". [Budgets](https://docs.cloud.google.com/billing/docs/how-to/budgets): an alerts-only budget "doesn't automatically cap Google Cloud or Google Maps Platform usage or spending". A Google blog of 2026-04-23 announced a private preview that named Maps; the current documentation does not list Maps, so it is treated as not available.
- gcloud-verified by the implementer, 2026-12-16, project `metro-station-finder-513617`, `gcloud quotas info describe <quotaId> --service=<svc> --format=json(quotaId,dimensionsInfos)` and `gcloud quotas preferences list`: the cap values in the Decision table. Rows whose `details` carry no `value` and whose preference has no `preferredValue` are read as 0 (Inferred: the API omits a zero value; the owner reported them as 0).
- gcloud-verified by the implementer, 2026-12-16, `gcloud services api-keys list --format=json(displayName,restrictions)` (no key string read): two keys in the one project, `metro-station-key-dev` and `metro-station-key-prod`, each restricted to `maps-backend`, `places` and `routes` and to HTTP referrers.
- Owner-reported on planning#298, 2026-12-16, Unverified by an agent (the Cloud Billing API is off on the project and the agent's service account has no billing access): a dedicated billing account linked to the Metro project only, and a $1 budget alert.

## Decision

We will treat the daily quota caps as the spending limit, sized so that a whole month of every cap hit cannot leave Google's free monthly allowance.

### The rule

Each daily cap is floor(F / 31), where F is the lowest free monthly allowance of any SKU that the capped quota metric can bill. A 31-day month at the cap then stays at or under F whatever tier each request lands in. A method the app never calls is capped at 0.

### The caps (gcloud-verified 2026-12-16)

| Quota (service, quota id)                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Daily cap | Lowest SKU it can bill, free per month                      | x 31  |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ----------------------------------------------------------- | ----- |
| Dynamic Maps (`maps-backend`, `BillableDefaultPerDayPerProject`)                                                                                                                                                                                                                                                                                                                                                                                                             | 161       | Dynamic Street View, 5,000 (Inferred: the metric is shared) | 4,991 |
| Autocomplete (`places`, `AutocompletePlacesRequestPerDayPerProject`)                                                                                                                                                                                                                                                                                                                                                                                                         | 322       | Autocomplete Requests, 10,000 (a single SKU)                | 9,982 |
| Place Details (`places`, `GetPlaceRequestPerDayPerProject`)                                                                                                                                                                                                                                                                                                                                                                                                                  | 32        | Place Details Enterprise, 1,000                             | 992   |
| Compute Routes (`routes`, `ComputeRoutesRequestsPerDay`)                                                                                                                                                                                                                                                                                                                                                                                                                     | 32        | Compute Routes Enterprise, 1,000                            | 992   |
| Route Matrix cells (`routes`, `ComputeRouteMatrixCellsPerDay`)                                                                                                                                                                                                                                                                                                                                                                                                               | 32        | Compute Route Matrix Enterprise, 1,000                      | 992   |
| Text Search, Nearby Search, media, review and grounding methods (`places`: `SearchTextRequestPerDayPerProject`, `SearchNearbyRequestPerDayPerProject`, `SearchMediaRequestPerDayPerProject`, `GetPhotoMediaRequestPerDayPerProject`, `LookupMediaRequestPerDayPerProject`, `SearchReviewPostsRequestPerDayPerProject`, `LookupReviewPostsRequestPerDayPerProject`, `LookupUserContentSummaryRequestPerDayPerProject`; `maps-backend`: `MapsGroundingWidgetPerDayPerProject`) | 0         | not used by the app                                         | 0     |
| 3D and photos (`maps-backend`, `3DBillableDefaultPerDayPerProject`; photos as above)                                                                                                                                                                                                                                                                                                                                                                                         | 0         | not used by the app                                         | 0     |

The Dynamic Maps row uses Dynamic Street View's 5,000 because the app cannot rule out that a panorama counts against the same `maps-backend` metric (Inferred; the app shows no Street View). Autocomplete Session Usage is free and unlimited, so it does not lower the Autocomplete cap.

### Billing, budget and spend cap

- Billing: a dedicated billing account, linked to the Metro project only, so no other project's usage shares it or its alert (owner-reported).
- Budget: a $1 budget alert on that account (owner-reported). It only notifies; it stops nothing.
- No spend cap: Google's enforced spend caps do not cover Maps Platform today (Web-verified above), and even where they apply, enforcement is not instant and overage is billed. The quota caps are the limit; a spend cap is reconsidered only when Google lists Maps as eligible.

### Keys

Every key is restricted to `maps-backend.googleapis.com`, `places.googleapis.com` and `routes.googleapis.com` and to HTTP referrers (development: localhost, 127.0.0.1 and `*.tashfiq61.workers.dev`; production: `metro-station-finder.com` and `www`). No other API is enabled on a key. Agents never create or read keys.

### Changing a cap

Raising any cap, or turning on a 0 row, needs the rule above applied to Google's pricing page read that day, and the owner's sign-off on the ticket, before the console changes. Lowering a cap needs neither.

## Consequences

- Easier: a copied key, a bug or a traffic spike stops at the caps with an error the app already shows as the provider-error state; no month can bill.
- Harder: the caps are small. 32 route requests a day is 32 results with the one-route-per-result design in force ([ADR-0009](0009-maps-provider-design.md)), or 8 plans with the planned four-route plan. 32 Place Details a day is 32 completed place searches. Growth beyond that is a cost decision for the owner.
- Open risk: the development and production keys sit in one project, and quotas are per project, so development use and abuse of the development key spend production's daily allowance. A separate production project would split them; it is the owner's call, not taken here.
- The console can drift without a pull request, as it did before 2026-12-16. Re-read the caps with `gcloud quotas info describe` at each Maps change and before each release.
- Revisit: Google's pricing page (undated) on every Maps change; the spend cap eligible services list.

## Alternatives considered

- Budget alert only: rejected; a budget does not cap Maps usage (Web-verified above).
- Spend cap budget: rejected for now; Maps is not an eligible service.
- One thirtieth of the Essentials allowance (ADR-0009's old rule): rejected; a request that lands on a Pro or Enterprise SKU would then exceed that SKU's smaller free allowance, and 30 days undercounts a 31-day month.
- A Worker proxy with its own rate limit: rejected; ADR-0009 keeps calls in the browser, and the proxy's key would still need these caps.

## Confirmation

`None (policy)`: no gate reads the Google console. The caps are checked by re-reading them with `gcloud quotas info describe` (Context, above) at each Maps change and before each release, and the change rule is enforced by review and the owner's sign-off.

## Amendment 2026-12-17 (planning#299): daily drift check

The expected caps in the Decision table live in one checked-in file, [`scripts/release/google-quota-caps.json`](../../scripts/release/google-quota-caps.json); a cap change edits the file and this table in the same pull request. The scheduled workflow `.github/workflows/google-quota-drift.yml` (daily and on dispatch) signs in through Workload Identity Federation as a service account holding `roles/cloudquotas.viewer` only, with no key, and runs [`scripts/release/google-quota-check.ts`](../../scripts/release/google-quota-check.ts). It fails the run, which GitHub's workflow-failure notification announces, when any live cap is above the file or a capped metric is missing. The owner creates the pool, provider, service account and repository variables once with [`scripts/release/google-quota-wizard.sh`](../../scripts/release/google-quota-wizard.sh). The Confirmation above is superseded: the drift check is the gate; the re-read at each Maps change and release stays.
