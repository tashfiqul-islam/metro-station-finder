# Glossary

The words the app, the code and the documents use. Report a missing term instead of coining one. The rules behind the domain terms are in the [nearest station specification](../specifications/nearest-station.md).

## Domain

| Term                | Meaning                                                                                                                                               |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Station             | One of the 16 open stations of MRT Line 6: an id, a name, a Bangla name, aliases and one coordinate. The coordinate is not an entrance or a platform. |
| Station ID          | A permanent lowercase slug, such as `farmgate`. Never a position in a list, never reused.                                                             |
| Alias               | Another exact label, such as `Farmagate`, that resolves to a Station ID.                                                                              |
| Bangla name         | `Station.bn`: the name as DMTCL writes it. Station search matches it; no screen shows it.                                                             |
| Coordinate          | A latitude and longitude in degrees, checked by `parseCoordinate`.                                                                                    |
| Location            | A point the rider gives: the device position, or a place chosen in search.                                                                            |
| Dhaka area          | The box `DHAKA_AREA` in core. Every location result stays inside it ([ADR-0041](../adr/0041-dhaka-service-area.md)).                                  |
| Nearest             | The station with the smallest geographic distance. Not the shortest walk.                                                                             |
| Geographic distance | The straight-line (Haversine) distance in kilometres.                                                                                                 |
| Walking distance    | The length of Google's walking route in metres.                                                                                                       |
| Fare                | The single journey amount in taka for two stations, from the fare table.                                                                              |
| Unknown fare        | An explicit result with no amount (`unknown-station` or `no-fare-entry`). Never zero.                                                                 |
| Same station        | One station at both ends: a zero fare in core, which the app never offers as a trip.                                                                  |
| No selection        | An end of the trip not chosen yet. There is no fare, not a zero fare.                                                                                 |
| Dataset version     | The name of the station and fare data in use, `baseline-v2`.                                                                                          |

## Screens and controls

The tab label comes first, the page title in brackets. The paths are in `apps/web/src/routes.tsx` and the words in the `copy.ts` files.

| Term                           | Meaning                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| Nearby (Nearest Metro station) | `/`: place search or Use my location, then the nearest station, the route and the fare.                            |
| Fare (Route and fare)          | `/fare` and `/fare/<from>/<to>`: a From and a To station and the fares between them.                               |
| Line (Line 6)                  | `/line`: the 16 stations in order.                                                                                 |
| Settings                       | `/settings`: theme, walking pace and recent stations.                                                              |
| Station detail (Station)       | `/station` and `/station/<id>`: one station, its place on the line and its fares. No tab.                          |
| Terms and privacy              | `/terms`: the Google Maps notice, what goes to Google and to our server, and what the device keeps. No tab.        |
| Use my location                | The button that asks for the device position. The app never asks without it.                                       |
| Walking route, car route       | Google's route between the location and the station, with its distance and time. Car times leave out live traffic. |
| Single journey fare            | The full fare.                                                                                                     |
| Card fare                      | The fare with an MRT Pass or Rapid Pass: 10% off.                                                                  |
| Concession fare                | The fare for people aged 65 or over, or with a disability: 25% off, rounded to a multiple of 5.                    |
| Out-of-area notice             | What a location outside the Dhaka area gets instead of a station.                                                  |
| Rough-location notice          | What a device position that is not precise enough to name a station gets.                                          |
| Walking pace                   | Normal or Slower. Slower adds 60 percent to walking times.                                                         |
| Recent stations                | Stations picked in search, kept on this device only and cleared in Settings.                                       |
| Theme                          | System, Light or Dark, kept on this device.                                                                        |
| Command palette                | The Ctrl+K (Cmd+K) dialog that finds a station or runs an action.                                                  |
| Offline                        | The chip shown while the device has no connection. Stations and fares work; place search does not.                 |
