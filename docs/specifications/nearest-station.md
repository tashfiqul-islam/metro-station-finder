# Stations, nearest station and fares

The settled rules of `packages/core`. Terms: [glossary](../product/glossary.md). Sources of the data: [Line 6 evidence](../evidence/dhaka-mrt-line-6.md).

## Station ids

- A `StationId` is a lowercase slug (`^[a-z0-9]+(-[a-z0-9]+)*$`), such as `uttara-north`. It is readable in links and reviews, and it does not depend on list order, so adding a station can never change a fare.
- An id is permanent. It is never reused, and a new spelling never changes it: a renamed station keeps its id and gains the old name as an alias. A closed station keeps its id, retired.

## Names and aliases

- `Station.name` is the English name the app shows. `Station.bn` is DMTCL's Bangla name in Unicode NFC, shown beside it on some screens. `Station.aliases` holds other labels: the legacy app's spellings and common romanised ones. The reviewed list is in `dataset.test.ts`.
- `resolveStation` matches a name or alias exactly and returns `undefined` for anything else. It never guesses.
- Station search in the app is looser: it compares names, aliases and Bangla names after case folding, with Bangla digits read as ASCII digits and spaces, hyphens and joiners removed.
- `validateDataset` rejects a label that two stations share and a Bangla name that is not NFC Bangla text.

## Differences from the legacy data

The dataset, `baseline-v2`, is the legacy app's 16 stations and 256 fares with exactly three corrected values. A test fails on any other difference.

| Station id      | Field      | Legacy                               | Now                    | Why                                                                          |
| --------------- | ---------- | ------------------------------------ | ---------------------- | ---------------------------------------------------------------------------- |
| `shahbagh`      | name       | `Shahbagh`                           | `Shahbag`              | DMTCL's station list, Wikipedia and OpenStreetMap                            |
| `bijoy-sharani` | name       | `Bijoy Sharani`                      | `Bijoy Sarani`         | Wikipedia and OpenStreetMap                                                  |
| `bijoy-sharani` | coordinate | 23.76767563448402, 90.38309390581901 | 23.7663936, 90.3830971 | OpenStreetMap station node 10294553601; the old point was 143 m to the north |

## Nearest station

- Stations are ranked by geographic (Haversine) distance only. It is not walking distance, time or accessibility.
- On an exact tie, the station that comes first in the dataset wins, so dataset order is part of the contract.
- An origin that fails `parseCoordinate` gives `no-result` with `invalid-coordinate`, even when the dataset is empty.
- An empty dataset gives `no-result` with `empty-dataset`. Core returns a value instead of throwing, so a caller cannot forget it.

## Fares

- `findFare` returns the fare, or `unknown-fare` with a reason. It never turns a missing fare into zero.
- `findFare(a, a)` is a real zero fare, distinct from "no selection" and from unknown. The app never offers the same station at both ends.
- Card and concession fares follow the [evidence](../evidence/dhaka-mrt-line-6.md#fare-rules).
