/**
 * The privacy rule for the URL and for storage (ADR-0028): a position, coordinate or place never goes into either.
 * Values there are closed sets (a theme name) or station ids, so two digits split by any run of `.`, `,`, `-`, `_`,
 * `;`, `:`, `+` or whitespace (a decimal number, a number pair, a coordinate written as a slug) are refused.
 */
const POSITION = /\d[\s.,;:_+-]+\d/u;

export const looksLikePosition = (text: string): boolean => POSITION.test(text);
