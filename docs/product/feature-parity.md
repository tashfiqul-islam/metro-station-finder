# Legacy parity

What the 2024 app did and what replaced it. That app is archived on the protected branch `legacy-master` (`af903d7`). It is evidence of old behavior only: never merge it, or anything descended from it, into `main`. Terms: [glossary](glossary.md).

| Journey        | The 2024 app                                                              | Today                                                                                                         |
| -------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Find a station | Google place search only; the straight-line distance, in miles under 1 km | place search or the device position, inside the Dhaka area; the walking or car distance and time, in km and m |
| Directions     | a walking route, and no station result when the route failed              | a walking or car route; a failed route keeps the station and the fare                                         |
| Fare           | two dropdowns; an unknown station threw an error                          | two pickers, a fare map and a page for each pair; an unknown station or fare is said in words                 |
| Data           | five stations spelled differently in two lists; no source                 | one versioned dataset with cited sources; the old spellings still resolve                                     |
| Google failure | the page showed an error, and search was disabled                         | our own line map, with stations and fares still working                                                       |

## Rules the rebuild must keep

Code comments cite these ids.

| ID  | Rule                                                                                                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | A denied, unavailable or timed-out device position shows its own message, and search still works.                                           |
| R2  | Empty text, text with no chosen suggestion, a place with no position and a search with no match are told apart, and each can be corrected.  |
| R3  | When Google fails to load, the app says so and offers a retry; fares and navigation keep working.                                           |
| R4  | A failed route never removes a valid nearest station, and its message goes away on recovery.                                                |
| R5  | A late answer to an earlier search never replaces a newer one.                                                                              |
| R6  | An invalid station or a missing fare is an explicit unknown, never zero. The same station twice is different from no choice.                |
| R7  | Stations have permanent ids and reviewed aliases, and data names its source, date and version. A label is never corrected without a record. |
| R8  | Tests use the versioned 16 stations and 256 fares, with exact-point, tie, invalid, empty and unit-boundary cases and a controlled provider. |

The station and fare rules behind R6 and R7 are in the [nearest station specification](../specifications/nearest-station.md).
