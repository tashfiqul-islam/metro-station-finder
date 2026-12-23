# ADR-0039: Zero-cost guardrails for Google Maps Platform

- Status: Accepted
- Date: 2026-12-16

## Context

The owner's rule: Metro must never incur a Google charge, even if someone copies the public browser key. A browser key is public by design ([ADR-0009](0009-maps-provider-design.md), [security](../agents/security.md)), and referrer restrictions can be spoofed outside a browser. Google's enforced spend caps do not cover Maps Platform, and a budget only alerts. So the per-project daily quota caps are what bound the bill.

## Decision

We treat the daily quota caps as the spending limit.

**The rule.** Each daily cap is floor(F / 31), where F is the lowest free monthly allowance of any SKU the capped quota metric can bill, from Google's pricing page. A 31-day month at the cap then stays at or under F whatever tier each request lands in. A method the app never calls is capped at 0.

**The caps.** The expected values are this table, project `metro-station-finder-513617`.

| Quota (service, quota id)                                                                                  | Daily cap | Lowest SKU it can bill, free per month                |
| ---------------------------------------------------------------------------------------------------------- | --------- | ----------------------------------------------------- |
| Dynamic Maps (`maps-backend`, `BillableDefaultPerDayPerProject`)                                           | 161       | Dynamic Street View, 5,000 (the metric may be shared) |
| Autocomplete (`places`, `AutocompletePlacesRequestPerDayPerProject`)                                       | 322       | Autocomplete Requests, 10,000                         |
| Place Details (`places`, `GetPlaceRequestPerDayPerProject`)                                                | 32        | Place Details Enterprise, 1,000                       |
| Compute Routes (`routes`, `ComputeRoutesRequestsPerDay`)                                                   | 32        | Compute Routes Enterprise, 1,000                      |
| Route Matrix cells (`routes`, `ComputeRouteMatrixCellsPerDay`)                                             | 32        | Compute Route Matrix Enterprise, 1,000                |
| Every other `places` method, `MapsGroundingWidgetPerDayPerProject` and `3DBillableDefaultPerDayPerProject` | 0         | not used by the app                                   |

**Billing.** A dedicated billing account linked to the Metro project only, with a $1 budget alert (owner-reported). No spend cap until Google lists Maps as eligible.

**Keys.** Every key is restricted to `maps-backend.googleapis.com`, `places.googleapis.com` and `routes.googleapis.com` and to HTTP referrers (development: localhost, 127.0.0.1 and `*.tashfiq61.workers.dev`; production: `metro-station-finder.com` and `www`). Agents never create or read keys.

**No drift check.** planning#330 removed the daily drift workflow and its Workload Identity credential: only the owner can change a cap in the console, and Google enforces the caps whatever this repository says. The owner compares the console with this table when coming back ([coming back](../runbooks/coming-back.md)).

**Changing a cap.** Raising any cap, or turning on a 0 row, needs the rule above applied to Google's pricing page read that day, and the owner's sign-off on the ticket, before the console changes. The same pull request edits this table. Lowering a cap needs neither.

## Consequences

- A copied key, a bug or a traffic spike stops at the caps; no month can bill.
- The caps are small: 32 route requests and 32 place searches a day. Growth is the owner's cost decision.
- Open risk: development and production keys share one project, so development use spends production's allowance.
- Re-read Google's pricing page on every Maps change.

Enforced by: Google's quota caps in the console; the change rule by review and owner sign-off.

## Amendments

- 2026-12-23, planning#353: the map loads when the app opens ([ADR-0009](0009-maps-provider-design.md) amendment, owner decision recorded on planning#349). Every visit to Nearby is now one Dynamic Maps load, so the 161 a day cap, shared by production, development and previews, is the real limit on map views: about 161 visits a day. The cap is unchanged; raising it follows "Changing a cap". Past the cap Google refuses the load. Whether a used-up cap calls `gm_authFailure`, as a refused key does, is Unverified; either way the provider reports Maps unavailable, the schematic is drawn and stations, fares and the line keep working (`e2e/base-map.e2e.ts`, "a refused map load"). On Data Saver or a 2G connection the map waits for "Show Google map", which also spares the cap.
