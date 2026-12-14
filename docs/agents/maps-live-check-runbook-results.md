# Maps live check runbook, part 2: reading the result

Part 2 of the [Maps live check runbook](maps-live-check-runbook.md). It holds how to read the output. Run by the owner, by hand, never by CI or an agent.

## Read the result

- `PASS`: no CSP message, version starts with `3.66`, station and route shown. Record the date, the commit and the output in the PR for METRO-88.
- A `CSP:` line names a blocked directive and host. Add only that source to `apps/web/public/_headers` and `headers.test.ts`, with the message as evidence in the PR and an ADR-0011 note. Do not add `'unsafe-eval'`, `blob:` or inline styles without such a line.
- Places requests per search: the widget sends its own requests per keystroke. If the count is high, the specification names the fallback (a custom combobox with debounce and a minimum length); that is a new decision.
- `Failed step: wait for the place search element`: the key did not reach the build or Maps did not load after the first focus (the plain input should then have been replaced by the notice "Place search is unavailable right now. Pick a station instead."). Check `.env` first. The script drives the `gmp-place-autocomplete` host element by click and keyboard because the widget's shadow root is probably closed; a later `Failed step` names the suggestion choice, or the station or route that never showed.
- `Failed step: typing did not reach the widget (no Places request seen)`: after the click and typing no request to `places.googleapis.com` appeared within 10 seconds. Typing is not retried (each attempt bills). Unverified: whether clicking the host focuses the inner input of Google's closed shadow root; the next run may fail with this label.
- Accessibility lines (roles and accessible names only; never values, typed text or URLs; names are scrubbed and cut at 80 characters):
  - `Search control: combobox "..."` (or `textbox`): the one text field or combobox inside the widget, at the first read, with its accessible name. "Inside the widget" means the accessibility node's DOM node id is in the subtree of the `gmp-place-autocomplete` element, shadow roots included (`DOM.getDocument` with `pierce`), the scoping the owner's probe used. The owner's probe measured `combobox "Search For a Place"` (Google's own name). If it was found only in the read after typing, the line says so. `Reached by Tab: yes/no` is information only. An empty name prints `Failed check: the search control has no accessible name` and FAILs: a screen reader would announce an unlabelled field.
  - `Search control: not found in the accessibility tree` with `Failed check: could not read inside the widget`: the widget element was not found in the DOM tree, the tree showed no text field or combobox inside it, or a DevTools read failed or timed out (10 s each). This FAILs on purpose, never a false PASS. The owner's probe found the shadow content in the tree, so a FAIL here is new information: check the widget by hand with a screen reader and record that instead.
  - `Combobox expanded: before typing no, after typing yes` and `Widget images: before typing A (B unnamed), after typing C (D unnamed)`: the expanded state is printed only when the same tree snapshot reports it (`not reported` otherwise, never guessed); images (Chrome's role is `image`) are counts only, since icon names are not needed. Option names are real place names and are never printed, only the count. Active descendant is not read.
  - `Unnamed images by parent: before typing ..., after typing option 5, button 2` and `Named images: before typing N, after typing N` (METRO-102): each unnamed image is counted under the role of its NEAREST meaningful ancestor. The walk goes up from the image and skips `ignored` nodes and the wrappers `generic`, `none`, `StaticText`, `InlineTextBox` and `LineBreak`, at most 12 steps; a cycle, a self-parent, a missing parent or the step cap gives `parent not reported`. Largest group first, at most 6 groups, then `more groups N`; `no unnamed images` when there are none. Roles and counts only; no names, no ids.
  - `Combobox description: before typing X, after typing Y` (METRO-102), a status only, never the text: `matches the hint` (equals our hint "Suggestions favor places in Dhaka." after trimming, collapsing spaces and ignoring case; extra text is different), `present but different (length N)` (`1000+` when longer than 1000), `absent` (a string description that is empty), or `not reported` (no `description` field, or one that is not a string; the DevTools type declares it optional and Chrome is understood to omit it when empty, so this may also mean none: Inferred). `not read` means the tree read failed.
  - `Suggestion list after typing: listbox with N options`: the popup exposed a listbox with options. `no listbox seen` is reported, not a FAIL: the popup may sit outside the tree or close before the read; check by hand.
  - `Accessibility: not attempted (the run stopped earlier)`: the run failed before the accessibility step (page not open, widget never attached, for example no key), so no read was made and no other accessibility line is printed. Fix the `Failed step` first.
  - `more than one candidate search field` (`Failed check`): the first read found two or more text fields, so none is chosen; FAIL. Read the listed count and check by hand.
  - `Tab order (... ended: reason)`: the focus stops from the top of the page as `role "name"`, at most 12, each marked `[in widget]` when its node is inside the widget subtree (the probe measured: combobox in the widget, button "Use my location", then focus left the page). The reason is `cap reached`, `wrapped to the first stop` (compared by DOM node id when both stops have one, otherwise by role and name), `focus left the page`, `focus on an ignored node` (the focused node is not exposed to a screen reader) or `read failed`. Read it for a sane order.
- After the run, check the Cloud console usage page: one search should be about ten Autocomplete requests, one Place Details (Essentials) and one Routes call.

## Which Routes SKU was billed

The Routes call may bill as Compute Routes Essentials, Pro or Enterprise; the pricing page does not name WALKING (Inferred: Essentials). To see which (Web-verified 2026-11-08 from Google's Cloud Billing reports documentation; console menu names can change):

1. Cloud console > Billing, then Go to linked billing account > Reports.
2. Filter Services = Routes API.
3. Group by = SKU.
4. Read the line `Routes: Compute Routes Essentials`, `Pro` or `Enterprise` that shows usage.

Billing data can lag up to 48 hours, so look a day or two after a run. The Quotas page is real time but is not a source of truth for billing.

`font-src` keeps `https://fonts.gstatic.com` (METRO-100). What past runs settled: [evidence](../evidence/metro-224.md#maps-live-check-recorded-runs).

## Script import

The one script-to-app import (`smoke-live.ts` reads the hint from the feature's `copy.ts`, which has no imports) is pinned by `scripts/policy/script-imports.test.ts`: any other script import under `apps/` fails it. It was chosen over a duplicated constant so the hint cannot drift.
