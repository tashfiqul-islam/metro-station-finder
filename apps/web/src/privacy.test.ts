import { stationIds } from "@metro/core";
import { expect, test } from "vitest";

import { looksLikePosition } from "./privacy";
import { THEME_ORDER } from "./theme/theme";

test("METRO-169 decimal numbers and number pairs look like a position, whatever the separator", () => {
  for (const text of ["12.3", "12.34,56.78", "12 , 56", "1,-2", "lat=1.5", "-0.1"])
    expect(looksLikePosition(text), text).toBe(true);
});

test("METRO-169 digit runs split by a hyphen, underscore, semicolon, colon or space look like a position too", () => {
  for (const text of ["23-8712-90-3671", "12_34", "12;56", "12:56", "12 56", "12+,+56"])
    expect(looksLikePosition(text), text).toBe(true);
});

test("METRO-169 digits in any script and the separators / | ~ * count too", () => {
  for (const text of ["২৩.৮৭", "২৩,৯০", "23/90", "23|90", "23~90", "23*90"])
    expect(looksLikePosition(text), text).toBe(true);
});

test("METRO-169 no station id and no theme value is flagged", () => {
  for (const text of [...stationIds, ...THEME_ORDER])
    expect(looksLikePosition(text), text).toBe(false);
});

test("METRO-169 station ids, theme names and plain words do not", () => {
  for (const text of ["mirpur-11", "uttara-north", "dark", "", "10", "a.b"])
    expect(looksLikePosition(text), text).toBe(false);
});
