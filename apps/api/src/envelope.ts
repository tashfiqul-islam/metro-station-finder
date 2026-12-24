import type { ErrorEnvelope } from "@metro/contracts";

export function envelope(code: string, message: string): ErrorEnvelope {
  return { error: { code, message } };
}
