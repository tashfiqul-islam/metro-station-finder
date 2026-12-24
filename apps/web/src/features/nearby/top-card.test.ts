import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vitest";

import { DIRECTIONS_CARD_PX, REST_CARD_REM, topHeight } from "./top-card";

// Read from disk: Vitest serves no CSS to a test, `?raw` included.
const shellCss = readFileSync(
  join(import.meta.dirname, "../../styles/components/shell.css"),
  "utf8",
);

const phone = { phone: true, mapLayout: true, directions: false, rootPx: 16 };

test("planning#355 the card heights match shell.css's --top-h for the rest and the directions card", () => {
  const rest = /\.app\[data-layout="map"\]\s*\{[^}]*?--top-h:\s*([\d.]+)rem/u.exec(shellCss);
  const directions =
    /\.app\[data-layout="map"\]\[data-top="directions"\]\s*\{[^}]*?--top-h:\s*([\d.]+)px/u.exec(
      shellCss,
    );
  expect(Number(rest?.[1])).toBe(REST_CARD_REM);
  expect(Number(directions?.[1])).toBe(DIRECTIONS_CARD_PX);
});

test("planning#355 a card grown past its CSS height writes its own height on a phone's map layout only", () => {
  // 7.75rem at 16 px is 124 px; the directions card is 102 px at any text size.
  expect(topHeight(124, phone)).toBe("");
  expect(topHeight(150, phone)).toBe("150px");
  expect(topHeight(102, { ...phone, directions: true })).toBe("");
  expect(topHeight(170, { ...phone, directions: true })).toBe("170px");
  expect(topHeight(110, { ...phone, directions: true, rootPx: 32 })).toBe("110px");
  // The desktop panel, or a shell not in the map layout, never gets the value written.
  expect(topHeight(400, { ...phone, phone: false })).toBe("");
  expect(topHeight(400, { ...phone, mapLayout: false })).toBe("");
});
