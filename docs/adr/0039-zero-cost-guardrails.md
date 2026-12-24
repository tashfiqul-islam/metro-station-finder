# ADR-0039: Zero-cost guardrails for Google Maps Platform

- Status: Accepted
- Date: 2026-12-16

## Context

The owner's rule: the project must never incur a Google charge, even if someone copies the public browser key. Referrer restrictions can be faked outside a browser, Google's spend caps do not cover Maps Platform, and a budget only sends an alert. Only the daily quota caps stop the bill.

## Decision

**The rule.** Each daily cap is at most F divided by 31, rounded down, where F is the lowest free monthly allowance of any product that quota can bill, from Google's pricing page. A full month at the cap is then free. A method the app never calls is capped at 0.

**The caps**, in project `metro-station-finder-513617`:

| Quota                                                                                                      | Daily cap | Lowest free monthly allowance           |
| ---------------------------------------------------------------------------------------------------------- | --------- | --------------------------------------- |
| Dynamic Maps (`maps-backend`, `BillableDefaultPerDayPerProject`)                                           | 161       | 5,000 (Dynamic Street View)             |
| Autocomplete (`places`, `AutocompletePlacesRequestPerDayPerProject`)                                       | 322       | 10,000 (Autocomplete Requests)          |
| Place Details (`places`, `GetPlaceRequestPerDayPerProject`)                                                | 32        | 1,000 (Place Details Enterprise)        |
| Compute Routes (`routes`, `ComputeRoutesRequestsPerDay`), walking and car together                         | 32        | 1,000 (Compute Routes Enterprise)       |
| Route Matrix cells (`routes`, `ComputeRouteMatrixCellsPerDay`)                                             | 32        | 1,000 (Compute Route Matrix Enterprise) |
| Every other `places` method, `MapsGroundingWidgetPerDayPerProject` and `3DBillableDefaultPerDayPerProject` | 0         | not used by the app                     |

**Billing.** A billing account linked to this project only, with a $1 budget alert.

**Keys.** Each key is restricted to the Maps JavaScript, Places (New) and Routes APIs and to its HTTP referrers: `metro-station-finder.com` and `www` for production; localhost, 127.0.0.1 and `*.tashfiq61.workers.dev` for development. Agents never create or read keys.

**Changing a cap.** Raising a cap, or turning on a 0 row, needs the rule applied to Google's pricing page read that day and the owner's sign-off on the ticket, before the console changes. The same pull request edits this table. Lowering a cap needs neither. Re-read the pricing page on every Maps change.

## Consequences

- A copied key, a bug or a rush of visitors stops at the caps. No month can bill.
- The caps are small: about 161 visits to Nearby a day, and 32 routes. Past a cap, Google refuses; our own map is drawn, and stations and fares keep working.
- Development and previews share the project, so they spend production's allowance.
- Nothing compares the console with this table; the owner does it on [coming back](../runbooks/coming-back.md).

Enforced by: Google's quota caps. The change rule is review only.
