/**
 * The privacy rule for the URL and for storage (ADR-0028): a position, coordinate or place never goes into either.
 * Values there are closed sets (a theme name) or station ids, so any decimal number or number pair is taken as a
 * coordinate and refused, whatever the separator or spacing.
 */
const POSITION = /\d\s*[.,]\s*-?\d/u;

export const looksLikePosition = (text: string): boolean => POSITION.test(text);
