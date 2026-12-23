# Dhaka MRT Line-6 research evidence (METRO-65)

Date: 2026-11-05 (all retrieval dates below). Base: ebbf0d6bb1361953ea079719427ebfc944f998a5 (`feature/metro-rebuild`). This is the source record behind `packages/core/src/stations/dataset.ts`; later name decisions are in the [glossary](../product/glossary.md).

Source trust labels: **Primary** (official DMTCL/DTCA publication, Gazette), **Secondary** (Wikipedia, OpenStreetMap, Wikidata, news), **Unverified** (not checked or not checkable). Technical labels follow `CLAUDE.md`: Repo-verified, Web-verified, Inferred, Unknown.

Untrusted input: every fetched page, PDF and API result was treated as data. No embedded instruction or text addressed to an AI was found in any fetched page; nothing was obeyed. `WebFetch` and `WebSearch` return model-written summaries, so every claim that rests only on one is labelled Secondary and flagged; claims marked Primary were read from raw downloads (HTML, PDF pages rendered to images, JSON APIs).

## Summary

**Headline answers**

1. **Operator.** Dhaka Mass Transit Company Limited (DMTCL, 100% government-owned company) operates and publishes. Its own letterhead (fare collection guidelines, dated 21 May 2023 in the site listing) names the **Road Transport and Highways Division** (Bangla: সড়ক পরিবহন ও মহাসড়ক বিভাগ), not the Bridges Division. The brief's "Bridges Division" premise is not supported by these documents. Primary.
2. **Fare authority.** The Dhaka Transport Coordination Authority (DTCA, under the Road Transport and Highways Division, Ministry of Road Transport and Bridges) fixed the fares by a notice dated **8 September 2022**, memo no. ৩৫.০২.০০০০.০১৬.৪৭.০০১.১৯-৩৭১, "following government direction", citing Metro Rail Act 2015 section 17 and Metro Rail Rules 2016 rule 22, and publishing the table under section 19 on www.dtca.gov.bd. Primary. The notice states no separate effective date; the first section opened 28 December 2022 (DMTCL FAQ).
3. **Fare rule.** Tk 5.00 per km; minimum Tk 20; maximum Tk 100 (Uttara North to Kamalapur, 20 km per the notice); 10% off when paying by smart card; free single trips for war-wounded freedom fighters to be arranged by DMTCL; special concession for people with special needs may be arranged. Primary.
4. **Official fare table.** A 17 x 17 station-to-station matrix (16 open stations plus Kamalapur), all values multiples of 10 from 20 to 100, symmetric, zero diagonal. Primary. Hosted on the DMTCL fare page (page content last updated 3 June 2026).
5. **Fare comparison: zero mismatches.** All 256 cells of the baseline 16 x 16 matrix equal the corresponding official cells (comparison script run 2026-11-05 against the dataset file; transcription of the scanned table checked for symmetry and diagonal). The official table additionally has the Kamalapur row/column, which the baseline lacks (not yet open).
6. **Fare history.** No revision of the standard fare found since the 2022 notice (Unverified as a negative). In 2024 the NBR said 15% VAT applies to metro tickets (Tk 20-100 would become Tk 23-115), but DMTCL did not raise fares and exemptions were extended (Secondary). A 25% concession for 65+ and persons with disabilities took effect 25 May 2026, superseding the 15% for persons with disabilities in the 2023 guideline (Secondary plus DMTCL sheet).
7. **Stations.** 16 stations are open (Uttara North to Motijheel, 20.10 km). Kamalapur (17th, 1.16 km extension, 21.26 km total) is under construction, not open. The baseline list and order is correct for the stations open on 2026-11-05. Two baseline names differ from other spellings (Bijoy Sharani, Shahbagh) and one official DMTCL page has typos (Framgate, Bijoy Sarawni).
8. **Launch dates (DMTCL FAQ, updated 17 Aug 2026).** Uttara North to Agargaon 28 December 2022; Agargaon to Motijheel 4 November 2023; construction inaugurated 26 June 2016. Kamalapur: 73.25% civil progress at 31 March 2026 (official); a 26 October 2026 news report says 85% overall and targets trial runs in February 2027 and commercial opening about July 2027 (Secondary). Wikipedia still says 1 January 2027 (Secondary, older).
9. **Coordinates.** Baseline coordinates are within 143 m of the OpenStreetMap station node and 118 m of the Wikidata coordinate for every station; **none exceeds 150 m**. Closest to the limit: Bijoy Sharani (143 m vs OSM). No official coordinate source exists. Secondary.
10. **Open data.** DMTCL publishes the fare table only as a scanned PDF image and the station and schedule lists as web tables; no API, open-data feed or machine-readable fare file found. No copyright or terms-of-use statement for the fare table found.

## Sources

All retrieved 2026-11-05 unless stated. URLs for objectstorage files are the direct links published on the DMTCL pages.

| ID  | Source                                                                                                                                                     | Publisher / label                                                                                                                                       |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | https://dmtcl.gov.bd/ (home; "site last updated 5 Nov 2026 11:49")                                                                                         | DMTCL. Primary                                                                                                                                          |
| S2  | https://dmtcl.gov.bd/pages/static-pages/6922df5a933eb65569e2169f (fare list and fare collection guidelines; content updated 3 Jun 2026)                    | DMTCL. Primary                                                                                                                                          |
| S3  | https://objectstorage.ap-dcc-gazipur-1.oraclecloud15.com/n/axvjbnqprylg/b/V2Ministry/o/office-dmtcl/2026/5/f1402a32-4693-4459-8ebc-6406d4f93c2c.pdf        | Fare list PDF (2 pages, scanned image): DTCA notice dated 8 Sep 2022 plus the 17 x 17 table. Primary                                                    |
| S4  | https://objectstorage.ap-dcc-gazipur-1.oraclecloud15.com/n/axvjbnqprylg/b/V2Ministry/o/office-dmtcl/2024/12/76ee116cb6ac4c3e81f24a9846d21f57.pdf           | DMTCL Fare Collection Guidelines (5 pages, bilingual; site listing date 21/05/2023). Primary                                                            |
| S5  | https://objectstorage.ap-dcc-gazipur-1.oraclecloud15.com/n/axvjbnqprylg/b/V2Ministry/o/office-dmtcl/2026/5/ed8fe695-2098-4869-b4bd-634d25f0dfc3.pdf        | Fare table for senior citizens (65+) and passengers with disabilities; DMTCL officer signatures dated 25.05.2026; site listing date 09/10/2023. Primary |
| S6  | https://dmtcl.gov.bd/pages/static-pages/6922e038933eb65569e260f0 (stations; content updated 4 Oct 2023); English via cookie `lang=en`                      | DMTCL. Primary                                                                                                                                          |
| S7  | https://dmtcl.gov.bd/pages/static-pages/6922df5f933eb65569e218ed (schedule; content updated 1 Sep 2026)                                                    | DMTCL. Primary                                                                                                                                          |
| S8  | https://dmtcl.gov.bd/pages/static-pages/6922e089933eb65569e27764 (FAQ, MRT Line-6; "updated 17 August 2026")                                               | DMTCL. Primary                                                                                                                                          |
| S9  | https://dmtcl.gov.bd/pages/static-pages/6922df35933eb65569e20980 (MRT Pass forms page; content updated 30 Apr 2024)                                        | DMTCL. Primary                                                                                                                                          |
| S10 | https://dmtcl.gov.bd/pages/notices (newest notice 3 Nov 2026; titles only read)                                                                            | DMTCL. Primary, titles only                                                                                                                             |
| S11 | https://dtca.gov.bd/ and https://www.dpp.gov.bd/upload_file/gazettes/18842_33525.pdf (Metro Rail Rules 2016, SRO 329-Law/2016, 1 Nov 2016)                 | DTCA site; Bangladesh Gazette. Primary. Gazette text not read (legacy font encoding, see Unverified).                                                   |
| S12 | https://overpass-api.de/api/interpreter query (OSM data timestamp 2026-11-05T05:55:09Z), nodes tagged `network=Dhaka Metro`, `station=subway`              | OpenStreetMap contributors, ODbL. Secondary                                                                                                             |
| S13 | https://www.wikidata.org/w/api.php?action=wbgetentities (items Q86800436 and 15 others, property P625)                                                     | Wikidata, CC0. Secondary                                                                                                                                |
| S14 | https://en.wikipedia.org/wiki/MRT_Line_6 (no edit date visible; revision 1364533770 reported)                                                              | Wikipedia. Secondary                                                                                                                                    |
| S15 | https://www.tbsnews.net/bangladesh/transport/metro-rail-fare-tk5-perkm-minimum-fare-tk20-490962 (6 Sep 2022)                                               | The Business Standard. Secondary                                                                                                                        |
| S16 | https://www.dinajpurtv.com/country/37015 (26 Oct 2026, Kamalapur progress); web searches for fare revisions, Kamalapur and apps                            | News and search summaries. Secondary                                                                                                                    |
| S17 | https://play.google.com/store/apps/details?id=com.bd.rapidpass.app (Rapid Pass app, DTCA)                                                                  | Google Play listing seen only via search summary. Secondary                                                                                             |
| S18 | https://www.dhakatribune.com/bangladesh/dhaka/339516/dmtcl-no-plan-to-hike-metro-rail-fare-right-now (15 Feb 2024)                                         | Dhaka Tribune. Secondary; confirmed through a search summary, not a full read in this session                                                           |
| S19 | https://www.tbsnews.net/bangladesh/transport/metro-rail-fare-not-increasing-tomorrow-dmtcl-888406 (30 Jun 2024) and related TBS and Daily Star VAT reports | The Business Standard, The Daily Star. Secondary; search summaries                                                                                      |
| S20 | https://www.tbsnews.net/bangladesh/transport/fare-discounts-launched-elderly-disabled-passengers-metro-rail-1448521 (May 2026)                             | The Business Standard. Secondary; search summary                                                                                                        |

## 2. Stations

**Open now (2026-11-05):** 16 stations, Uttara North to Motijheel, 20.10 km (DMTCL FAQ: overall construction 99.65% at 31 Jul 2026, both open sections 100%). The schedule page (updated 1 Sep 2026) lists only Uttara North and Motijheel as termini, and the FAQ's actual running time is 33.36 minutes stopping at 16 stations. Per-station "open" status is not published as a list; all 16 are inferred open from these statements (Inferred). Secondary sources report Mirpur 10 and Kazipara were closed after July 2024 and reopened in Sep/Oct 2024 (S14, Unverified detail).

| #   | Bangla (DMTCL stations page, Oct 2023) | DMTCL English page (Oct 2023) | Fare-table Bangla (2022) | Baseline name (id)            | Baseline match                                |
| --- | -------------------------------------- | ----------------------------- | ------------------------ | ----------------------------- | --------------------------------------------- |
| 1   | উত্তরা উত্তর                              | Uttara North                  | উত্তরা নর্থ                 | Uttara North (`uttara-north`) | yes                                           |
| 2   | উত্তরা সেন্টার                             | Uttara Center                 | উত্তরা সেন্টার               | Uttara Center                 | yes                                           |
| 3   | উত্তরা দক্ষিণ                             | Uttara South                  | উত্তরা সাউথ                 | Uttara South                  | yes                                           |
| 4   | পল্লবী                                  | Pallabi                       | পল্লবী                    | Pallabi                       | yes                                           |
| 5   | মিরপুর-১১                               | Mirpur-11                     | মিরপুর-১১                 | Mirpur 11                     | hyphen/space variant                          |
| 6   | মিরপুর-১০                               | Mirpur-10                     | মিরপুর-১০                 | Mirpur 10                     | hyphen/space variant                          |
| 7   | কাজীপাড়া                                  | Kazipara                      | কাজীপাড়া                    | Kazipara                      | yes                                           |
| 8   | শেওড়াপাড়া                                 | Shewrapara                    | শেওড়াপাড়া                   | Shewrapara                    | yes                                           |
| 9   | আগারগাঁও                                  | Agargaon                      | আগারগাঁও                    | Agargaon                      | yes                                           |
| 10  | বিজয় সরণি                              | Bijoy Sarawni (sic)           | বিজয় সরণি                | Bijoy Sharani                 | spelling differs                              |
| 11  | ফার্মগেট                                 | Framgate (sic)                | ফার্মগেট                   | Farmgate                      | baseline correct; DMTCL English page has typo |
| 12  | কারওয়ান বাজার                              | Karwan Bazar                  | কারওয়ান বাজার                | Karwan Bazar                  | yes                                           |
| 13  | শাহবাগ                                   | Shahbag                       | শাহবাগ                     | Shahbagh                      | spelling differs                              |
| 14  | ঢাকা বিশ্ববিদ্যালয়                          | Dhaka University              | ঢাকা বিশ্ববিদ্যালয়            | Dhaka University              | yes                                           |
| 15  | বাংলাদেশ সচিবালয়                          | Bangladesh Secretariat        | সচিবালয়                   | Bangladesh Secretariat        | yes (fare table abbreviates in Bangla)        |
| 16  | মতিঝিল                                 | Motijheel                     | মতিঝিল                   | Motijheel                     | yes                                           |
| 17  | কমলাপুর                                  | not on the English page       | কমলাপুর                    | none                          | not open                                      |

Notes. (a) The Bangla stations page lists 17 stations; the English version of the same page lists 16 and omits Kamalapur (Primary, both fetched). (b) The DMTCL English page is the only official English spelling source reached. Station signage, the DMTCL app or other signage were not seen, so "as used by signage" is Unverified. Official guideline text (S4) uses "Agargaon" and "Motijheel". (c) Station codes or ids: none published by DMTCL on the pages read; Wikipedia shows numeric codes that change ("names and codes may change"), Secondary and not authoritative. (d) Order: DMTCL's numbered list matches the baseline array order exactly for 1-16. The baseline order is therefore the official order. (e) Official line length 21.26 km, 17 stations, route to Kamalapur railway station frontage; planned station plazas at Uttara North, Agargaon, Farmgate and Kamalapur (FAQ). (f) Baseline vocabulary: the baseline dataset uses "Shahbagh" and "Bijoy Sharani"; the brief for this research said "Shahbag" and "Bijoy Sarani", so the brief itself was not exact.

**Bangla names re-read (planning#359, 2026-12-23).** The Bangla stations page (S6) was downloaded again on 2026-12-23 (page footer: content last updated Wednesday 4 October 2023). The 16 open-station names in the table above are unchanged and are the `bn` values in the dataset. The page writes ড় and য় as the precomposed code points U+09DC and U+09DF; the dataset stores their NFC form (U+09A1 U+09BC and U+09AF U+09BC), which reads the same. Primary.

**Opening dates**

| Section                          | DMTCL (Primary, S8)                                 | Wikipedia (Secondary, S14)         |
| -------------------------------- | --------------------------------------------------- | ---------------------------------- |
| Construction inaugurated         | 26 June 2016                                        | not read                           |
| Uttara North to Agargaon         | 28 December 2022 (commercial operation inaugurated) | 29 December 2022 (public service)  |
| Agargaon to Motijheel            | 4 November 2023                                     | 5 November 2023 (public service)   |
| Motijheel to Kamalapur (1.16 km) | 73.25% civil progress at 31 Mar 2026; not open      | target 1 January 2027 (older text) |

One-day differences are likely the inauguration day versus the first public-service day (Inferred). Wikipedia also lists per-station opening dates for intermediate stations in 2023 (for example Uttara Center 18 Feb 2023, Bijoy Sarani 13 Dec 2023); these are Secondary and not confirmed by DMTCL pages read, so they are Unverified.

**Kamalapur status.** Official: 73.25% at 31 March 2026 (FAQ updated 17 Aug 2026). Secondary, 26 Oct 2026: 85% complete, track laying about 30%, trial run February 2027 at the earliest (earlier plan January), commercial opening target late June or early July 2027 (project director quoted). No opening date has been announced. Longer-range plan: Uttara North to Tongi (7.5 km) per Wikipedia; DMTCL FAQ lists no date (Unverified).

## 3. Fares

### Fare rule and tickets (Primary, S3 and S4)

- Rate Tk 5.00 per km; minimum Tk 20; maximum Tk 100 for the whole line (20 km, Uttara North to Kamalapur).
- Rounding. The notice states none for the standard table. Observed: every standard value is a multiple of 10 (20 to 100). Press reports Uttara to Agargaon (11.73 km) at Tk 60, consistent with 5 x 11.73 = 58.65 rounded to the nearest 10 (Inferred; per-station route distances are not published in the sources read, so the matrix cannot be reconstructed from distances alone, and none was needed because the table itself is published).
- Ticket types (DMTCL FAQ, 17 Aug 2026): Single Journey Ticket (SJT) and MRT Pass; DTCA Rapid Pass holders can also ride. SJT bought at ticket vending machine or ticket office, valid until midnight on the day of purchase (the English column reads 12:00 PM, the Bangla column says night 12:00; Bangla and the FAQ say midnight, so the English text is likely a slip, Inferred).
- MRT Pass (guideline of 21 May 2023, price may have changed): Tk 500 initial, of which Tk 200 refundable deposit and Tk 300 usable balance; 10-year validity; maximum stored value Tk 10,000; 10% fare discount. Top-up at vending machine, ticket office or excess fare office.
- Concessions: 10% for smart cards (notice item ঘ and guideline); war-wounded freedom fighters free single journey on showing ID at the ticket office; persons with special needs 15% on SJT (guideline, Department of Social Services ID); children under 3 feet travel free with a guardian.
- Senior citizens (65+) and persons with disabilities: 25% off single-journey tickets, effective 25 May 2026 (TBS, Secondary: https://www.tbsnews.net/bangladesh/transport/fare-discounts-launched-elderly-disabled-passengers-metro-rail-1448521, URL confirmed by search 2026-11-05; the report says an event at Farmgate station launched it, IDs are required (National ID for seniors, the social-welfare disability card for disabled passengers), companions pay the full fare, and the 15% for persons with disabilities rose to 25%). Consistent with the DMTCL sheet (S5, Primary) signed 25.05.2026: fares are 25% off the standard fare rounded to a multiple of 5 with exact halves rounded down in its examples (22.5 gives 20, 37.5 gives 35, 52.5 gives 50, 67.5 gives 65); minimum Tk 15; Uttara North to Motijheel Tk 75; bought at ticket offices. The 15% in the 2023 guideline is therefore superseded for persons with disabilities; the senior 25% is new. The sheet is not a DTCA notice and its website listing date (09/10/2023) disagrees with its signatures (May 2026), so its listing date is unreliable.
- Overstay and penalties (guideline): paid-area time limits of 40 minutes (Uttara North to Agargaon) and 60 minutes (to Motijheel); overstay is charged double the maximum fare for the section; a person in the paid area without a ticket pays double the line's maximum fare. Not needed for the app.

### Official matrix versus baseline

The official matrix (taka, single journey, standard fare). Columns use the station numbers of the table in section 2.

| From \ To | 1   | 2   | 3   | 4   | 5   | 6   | 7   | 8   | 9   | 10  | 11  | 12  | 13  | 14  | 15  | 16  | 17  |
| --------- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1         | 0   | 20  | 20  | 30  | 30  | 40  | 40  | 50  | 60  | 60  | 70  | 80  | 80  | 90  | 90  | 100 | 100 |
| 2         | 20  | 0   | 20  | 20  | 30  | 30  | 40  | 40  | 50  | 60  | 60  | 70  | 80  | 80  | 90  | 90  | 100 |
| 3         | 20  | 20  | 0   | 20  | 20  | 30  | 30  | 40  | 40  | 50  | 60  | 60  | 70  | 70  | 80  | 90  | 90  |
| 4         | 30  | 20  | 20  | 0   | 20  | 20  | 20  | 30  | 30  | 40  | 50  | 50  | 60  | 60  | 70  | 80  | 80  |
| 5         | 30  | 30  | 20  | 20  | 0   | 20  | 20  | 20  | 30  | 40  | 40  | 50  | 50  | 60  | 70  | 70  | 80  |
| 6         | 40  | 30  | 30  | 20  | 20  | 0   | 20  | 20  | 20  | 30  | 30  | 40  | 50  | 50  | 60  | 60  | 70  |
| 7         | 40  | 40  | 30  | 20  | 20  | 20  | 0   | 20  | 20  | 20  | 30  | 40  | 40  | 50  | 50  | 60  | 70  |
| 8         | 50  | 40  | 40  | 30  | 20  | 20  | 20  | 0   | 20  | 20  | 20  | 30  | 40  | 40  | 50  | 50  | 60  |
| 9         | 60  | 50  | 40  | 30  | 30  | 20  | 20  | 20  | 0   | 20  | 20  | 20  | 30  | 30  | 40  | 50  | 50  |
| 10        | 60  | 60  | 50  | 40  | 40  | 30  | 20  | 20  | 20  | 0   | 20  | 20  | 20  | 30  | 40  | 40  | 50  |
| 11        | 70  | 60  | 60  | 50  | 40  | 30  | 30  | 20  | 20  | 20  | 0   | 20  | 20  | 20  | 30  | 30  | 40  |
| 12        | 80  | 70  | 60  | 50  | 50  | 40  | 40  | 30  | 20  | 20  | 20  | 0   | 20  | 20  | 20  | 30  | 30  |
| 13        | 80  | 80  | 70  | 60  | 50  | 50  | 40  | 40  | 30  | 20  | 20  | 20  | 0   | 20  | 20  | 20  | 30  |
| 14        | 90  | 80  | 70  | 60  | 60  | 50  | 50  | 40  | 30  | 30  | 20  | 20  | 20  | 0   | 20  | 20  | 20  |
| 15        | 90  | 90  | 80  | 70  | 70  | 60  | 50  | 50  | 40  | 40  | 30  | 20  | 20  | 20  | 0   | 20  | 20  |
| 16        | 100 | 90  | 90  | 80  | 70  | 60  | 60  | 50  | 50  | 40  | 30  | 30  | 20  | 20  | 20  | 0   | 20  |
| 17        | 100 | 100 | 90  | 80  | 80  | 70  | 70  | 60  | 50  | 50  | 40  | 30  | 30  | 20  | 20  | 20  | 0   |

Method: the DTCA page 2 (S3) was rendered to a 3x image, cropped into left and right halves and read cell by cell by eye (the PDF has no text layer, so no OCR). The transcription was then checked mechanically: symmetric (zero asymmetric pairs), zero diagonal, 17 x 17, then compared with the 16 x 16 `amounts` array parsed from `packages/core/src/data/baseline-dataset.ts` at base ebbf0d6. Result: 0 mismatches in 256 cells. The check is independent in the sense that both matrices were produced separately; they agree everywhere, which is strong evidence that neither was misread. Residual risk: a systematic misread of the same cell on both would still pass; reviewers may spot-check against S3.

**Mismatch list: none.** Kamalapur column (stations 1 to 16 to Kamalapur): 100, 100, 90, 80, 80, 70, 70, 60, 50, 50, 40, 30, 30, 20, 20, 20.

The official table has no zero off the diagonal and is symmetric, so the dataset's validation rules (zero only on the diagonal, symmetric) are consistent with it.

## 4. Coordinates

**What the sources are.** No official DMTCL coordinate list or station-location publication was found (Unknown whether one exists in the route-alignment PDFs, which were not opened). Best available: OpenStreetMap station nodes (`railway=station`, `station=subway`, `network=Dhaka Metro`; one node per station) and Wikidata P625, both WGS84 degrees. Wikidata values are close to the OSM positions (maximum 60 m apart, Shahbagh) and are probably derived from OSM, Wikipedia or maps, not from independent survey (Inferred). Both are Secondary. All 16 Wikidata coordinates were retrieved directly from the Wikidata API and re-queried on 2026-11-05 with identical results; an independent verifier re-fetched the Wikidata coordinates and reproduced the numbers for 11 stations: Uttara North, Uttara South, Mirpur 11, Kazipara, Dhaka University, Bangladesh Secretariat, Shahbagh, Farmgate, Bijoy Sharani, Karwan Bazar and Motijheel. The other five (Uttara Center, Pallabi, Mirpur 10, Shewrapara, Agargaon) were retrieved by the author only and not independently re-fetched. OSM was queried through Overpass at the data timestamp 2026-11-05T05:55:09Z. Kamalapur has an OSM node, 10997298540 (`railway=proposed`, `station=subway`, Wikidata Q118704096) at 23.7318719, 90.4253444; the Wikidata coordinate is 23.7329588, 90.4254561, about 121 m apart. The station is not open and has no effect on the 16, so it is excluded from the table (my first Overpass query asked only for `railway=station`, which missed this proposed node).

**Distances.** Haversine, mean Earth radius 6,371,008.8 m (the legacy app used 6,371 km; the difference is under 0.01%), computed between the dataset coordinate and each source coordinate. Threshold 150 m: **no station exceeds it.**

| #   | Station                | Baseline lat, lon    | OSM node (id)    | OSM lat, lon         | d baseline to OSM (m) | Wikidata lat, lon    | d baseline to Wikidata (m) | OSM to Wikidata (m) |
| --- | ---------------------- | -------------------- | ---------------- | -------------------- | --------------------- | -------------------- | -------------------------- | ------------------- |
| 1   | Uttara North           | 23.869076, 90.367499 | node 10292253840 | 23.869107, 90.367530 | 5                     | 23.869123, 90.367563 | 8                          | 4                   |
| 2   | Uttara Center          | 23.859884, 90.365563 | node 10292253837 | 23.859721, 90.365183 | 43                    | 23.859579, 90.365116 | 57                         | 17                  |
| 3   | Uttara South           | 23.846048, 90.363488 | node 10292253843 | 23.845904, 90.363153 | 38                    | 23.845772, 90.363122 | 48                         | 15                  |
| 4   | Pallabi                | 23.826622, 90.364623 | node 6292785241  | 23.826157, 90.364186 | 68                    | 23.826167, 90.364250 | 63                         | 7                   |
| 5   | Mirpur 11              | 23.819487, 90.365693 | node 10294007262 | 23.819096, 90.365281 | 60                    | 23.819069, 90.365281 | 63                         | 3                   |
| 6   | Mirpur 10              | 23.808677, 90.368289 | node 6292785240  | 23.808365, 90.368261 | 35                    | 23.808359, 90.368240 | 36                         | 2                   |
| 7   | Kazipara               | 23.799972, 90.371789 | node 10294007258 | 23.799241, 90.371988 | 84                    | 23.799217, 90.371977 | 86                         | 3                   |
| 8   | Shewrapara             | 23.790731, 90.375731 | node 6292785237  | 23.790963, 90.375509 | 34                    | 23.790901, 90.375491 | 31                         | 7                   |
| 9   | Agargaon               | 23.778528, 90.380105 | node 6292785236  | 23.778427, 90.380050 | 13                    | 23.778474, 90.380032 | 10                         | 5                   |
| 10  | Bijoy Sharani          | 23.767676, 90.383094 | node 10294553601 | 23.766394, 90.383097 | 143                   | 23.766614, 90.383084 | 118                        | 25                  |
| 11  | Farmgate               | 23.759344, 90.387217 | node 10294553594 | 23.759039, 90.387111 | 36                    | 23.759030, 90.387095 | 37                         | 2                   |
| 12  | Karwan Bazar           | 23.751353, 90.392977 | node 10294576119 | 23.751266, 90.392776 | 23                    | 23.751332, 90.392693 | 29                         | 11                  |
| 13  | Shahbagh               | 23.739701, 90.396086 | node 10294553581 | 23.739465, 90.395985 | 28                    | 23.738926, 90.395931 | 88                         | 60                  |
| 14  | Dhaka University       | 23.732024, 90.396615 | node 10294553569 | 23.731683, 90.396823 | 43                    | 23.731765, 90.396687 | 30                         | 17                  |
| 15  | Bangladesh Secretariat | 23.730111, 90.406693 | node 10294553574 | 23.730013, 90.407484 | 81                    | 23.729984, 90.407736 | 107                        | 26                  |
| 16  | Motijheel              | 23.728141, 90.419341 | node 10997298523 | 23.728059, 90.419055 | 31                    | 23.728085, 90.419043 | 31                         | 3                   |

Maximum: 143 m against OSM (Bijoy Sharani: the baseline point is 143 m due north of the OSM node, latitude 23.767676 against 23.766394; the OSM platform stop nodes agree with the station node; resolved in METRO-67: the dataset now uses the OSM node, with the source recorded in `packages/core/src/stations/dataset.ts`), 118 m against Wikidata (same station). Median about 37 m against OSM. The baseline datum is unknown (glossary); WGS84 is what Google Maps uses, and these differences are consistent with picking a point on the map by hand.

**What "station location" means.** Neither OSM nor Wikidata states it. An OSM station node on an elevated viaduct station is normally placed at or near the station building (Inferred; not checked against imagery); it is not an entrance position. Entrances (stairs or lifts at street level) are mostly not mapped in the area (a single `railway=subway_entrance` node was returned in the whole bounding box, near Shahbagh) so entrance-level walking distance cannot be supported from these sources. No official entrance or platform data is published on the DMTCL pages read. For building and later entrance positions the most trustworthy available source is OSM, because positions can be inspected and corrected against imagery and the data can be re-queried with a timestamp; Wikidata copies it with a lag. A field survey or a DMTCL-provided list would outrank both (Unknown whether DMTCL would provide one).
