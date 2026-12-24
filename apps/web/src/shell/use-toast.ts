import { useContext } from "react";

import { ApiContext } from "./toast";
import type { ToastApi } from "./toast";

/**
 * The toast API for a screen (`toast.tsx`), out of the entry, which only screens read (planning#366). Throws outside
 * `AppShell`, so a misplaced caller fails visibly.
 */
export function useToast(): ToastApi {
  const api = useContext(ApiContext);
  if (api === null) throw new Error("useToast needs AppShell");
  return api;
}
