/* =========================================================
   src/ui/theme.js — theme picker panel (light/dark/midnight)
   ---------------------------------------------------------
   Moved out of the core module (wave 1 of the codebase split).
   Self-contained: DOM + localStorage only, no app state.
   ========================================================= */

export function applyTheme(theme) {
  const safeTheme = ["light", "dark", "midnight"].includes(theme) ? theme : "light";
  document.documentElement.dataset.theme = safeTheme;
  localStorage.setItem("chatbox-theme", safeTheme);
  document.querySelectorAll(".theme-option").forEach((button) => {
    const active = button.dataset.theme === safeTheme;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

applyTheme(localStorage.getItem("chatbox-theme") || "light");

const themePanel = document.getElementById("themePanel");
const themeNavBtn = document.getElementById("themeNavBtn");

export function positionThemePanel() {
  if (!themePanel || !themeNavBtn) return;
  const rect = themeNavBtn.getBoundingClientRect();
  const gap = 10;
  const panelWidth = themePanel.offsetWidth || 250;
  const panelHeight = themePanel.offsetHeight || 150;
  const left = Math.max(8, Math.min(rect.right + gap, window.innerWidth - panelWidth - 8));
  const top = Math.max(8, Math.min(rect.top + rect.height / 2, window.innerHeight - panelHeight / 2 - 8));
  themePanel.style.left = `${left}px`;
  themePanel.style.top = `${top}px`;
}

export function setThemePanel(open) {
  if (!themePanel) return;
  themePanel.classList.toggle("open", open);
  themePanel.setAttribute("aria-hidden", String(!open));
  themeNavBtn?.setAttribute("aria-expanded", String(open));
  if (open) requestAnimationFrame(positionThemePanel);
}

themeNavBtn?.setAttribute("aria-expanded", "false");
themeNavBtn?.addEventListener("click", (event) => {
  event.stopPropagation();
  setThemePanel(!themePanel?.classList.contains("open"));
});
document.getElementById("closeThemeBtn")?.addEventListener("click", () => setThemePanel(false));
document.querySelectorAll(".theme-option").forEach((button) => {
  button.addEventListener("click", () => {
    applyTheme(button.dataset.theme);
    setThemePanel(false);
  });
});
document.addEventListener("click", (event) => {
  if (themePanel?.classList.contains("open") && !themePanel.contains(event.target) && !themeNavBtn?.contains(event.target)) {
    setThemePanel(false);
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") setThemePanel(false);
});
window.addEventListener("resize", () => {
  if (themePanel?.classList.contains("open")) positionThemePanel();
});
