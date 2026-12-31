export type ThemeChoice = "system" | "light" | "dark";

const KEY = "llama-forge-theme";
const systemLight = () => window.matchMedia("(prefers-color-scheme: light)");

export function getTheme(): ThemeChoice {
  const saved = localStorage.getItem(KEY);
  return saved === "light" || saved === "dark" ? saved : "system";
}

function apply() {
  const choice = getTheme();
  const light =
    choice === "light" || (choice === "system" && systemLight().matches);
  document.documentElement.dataset.theme = light ? "light" : "dark";
}

export function setTheme(choice: ThemeChoice) {
  localStorage.setItem(KEY, choice);
  apply();
}

/** Applies the saved theme and follows the system while no override is set. */
export function initTheme() {
  apply();
  systemLight().addEventListener("change", apply);
}
