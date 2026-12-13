/** A ref to an element of this shell; callers run only while it is mounted, and fail visibly if it is not. */
export function mounted<E extends Element>(ref: { readonly current: E | null }): E {
  if (ref.current === null) throw new Error("AppShell is not mounted");
  return ref.current;
}
