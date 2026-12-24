import { useContext } from "react";

import { ApiContext } from "./toast";
import type { ToastApi } from "./toast";

/**
 * The toast API for a screen, out of the entry, which never reads it. Throws outside `AppShell`, so a misplaced
 * caller fails visibly.
 */
export function useToast(): ToastApi {
  const api = useContext(ApiContext);
  if (api === null) throw new Error("useToast needs AppShell");
  return api;
}
