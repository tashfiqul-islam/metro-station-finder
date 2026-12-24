import { expect } from "vitest";

const EXPECTED = {
  "x-content-type-options": "nosniff",
  "permissions-policy": "geolocation=(self)",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "cross-origin-opener-policy": "same-origin",
} as const;

/** The headers the Worker sets on every response of its own. */
export function expectSecurityHeaders(response: Response): void {
  for (const [name, value] of Object.entries(EXPECTED)) {
    expect(response.headers.get(name)).toBe(value);
  }
}
