import { useMaps } from "../../adapters/maps/context";
import { useOnline } from "../../online";

/**
 * Whether place suggestions can be asked for: the browser reports a connection and Maps did not fail to load. `online`
 * is returned too, because the notice says "offline" or "unavailable".
 */
export function usePlacesAvailable(): { readonly available: boolean; readonly online: boolean } {
  const { status } = useMaps();
  const online = useOnline();
  return { available: online && status !== "unavailable", online };
}
