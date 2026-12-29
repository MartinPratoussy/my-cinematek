/* Shared dark/light theme switch for the public site and admin studio.
   The initial theme is applied by a small inline script in <head> to avoid a
   flash of the wrong palette; this file wires up the running-head button. */

(() => {
  const THEME_KEY = "my-cinematek-theme";
  const toggle = document.getElementById("theme-toggle");
  const themeColor = document.querySelector('meta[name="theme-color"]');
  const systemTheme = window.matchMedia?.("(prefers-color-scheme: dark)");

  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    if (themeColor) themeColor.content = theme === "dark" ? "#15110E" : "#F1ECE2";
    if (!toggle) return;
    const dark = theme === "dark";
    toggle.setAttribute("aria-pressed", String(dark));
    toggle.setAttribute("aria-label", dark ? "Passer en thème clair" : "Passer en thème sombre");
    toggle.title = dark ? "Thème clair" : "Thème sombre";
    const label = toggle.querySelector(".theme-toggle-label");
    if (label) label.textContent = dark ? "Jour" : "Nuit";
  }

  applyTheme(document.documentElement.dataset.theme || "light");

  toggle?.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    try { localStorage.setItem(THEME_KEY, next); } catch (_) {}
    applyTheme(next);
  });

  /* Follow the system setting while the reader hasn't chosen explicitly. */
  systemTheme?.addEventListener?.("change", (event) => {
    let stored;
    try { stored = localStorage.getItem(THEME_KEY); } catch (_) {}
    if (!stored) applyTheme(event.matches ? "dark" : "light");
  });
})();
