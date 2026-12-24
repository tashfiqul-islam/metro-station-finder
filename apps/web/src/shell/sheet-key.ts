/**
 * What a screen spreads on its key element for the sheet (`SHEET_KEY_SELECTOR` in `sheet.ts`, ADR-0042). Its own module,
 * so only the lazy screens that use it carry it, not the entry.
 */
export const SHEET_KEY = { "data-sheet-key": "" } as const;
