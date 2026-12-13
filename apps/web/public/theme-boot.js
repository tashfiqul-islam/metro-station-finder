// Pre-paint theme (ADR-0021): THEME_KEY, then the legacy key.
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
