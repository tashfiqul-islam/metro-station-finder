(() => {
  const h = document.documentElement;
  let v = "";
  try {
    const s = localStorage;
    v = s.getItem("msf:v1:theme") ?? s.getItem("msf-theme") ?? "";
  } catch {
    // System
  }
  if (v !== "light" && v !== "dark") {
    h.removeAttribute("data-theme");
    return;
  }
  h.setAttribute("data-theme", v);
  const c = document.querySelector(`meta[data-scheme=${v}]`)?.getAttribute("content");
  if (c)
    for (const t of document.querySelectorAll("meta[name=theme-color]"))
      t.setAttribute("content", c);
})();
// The home page loads Google's map when it opens: connect early, but never when `leanConnection` (lean.ts) would wait.
(() => {
  const c = /** @type {{ saveData?: boolean, effectiveType?: string } | undefined} */ (
    Reflect.get(navigator, "connection")
  );
  if (location.pathname !== "/" || !navigator.onLine) return;
  if (c?.saveData || /2g/u.test(c?.effectiveType ?? "")) return;
  const link = document.createElement("link");
  link.rel = "preconnect";
  link.href = "https://maps.googleapis.com";
  document.head.append(link);
})();
