import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App.tsx";
import "./styles.css";

if ("serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/duet/sw.js", { scope: "/duet/" });
}

// Android keeps an installed app alive for days, so a page opened before a new build keeps running
// the old code. Coming back to the app checks the served page and reloads into a newer build,
// unless the user has text typed that a reload would lose.
const ENTRY = /\/duet\/assets\/index-[\w-]+\.js/;
const runningEntry = ENTRY.exec(document.documentElement.innerHTML)?.[0];
const reloadIfUpdated = async () => {
  if (document.visibilityState !== "visible" || runningEntry === undefined) return;
  // oxlint-disable-next-line effecttsgo/global-fetch -- one same-origin check outside any Effect runtime.
  const response = await fetch("/duet/", { cache: "no-store", credentials: "same-origin" });
  if (!response.ok) return;
  const served = ENTRY.exec(await response.text())?.[0];
  if (served === undefined || served === runningEntry) return;
  const typing = [...document.querySelectorAll("textarea")].some((field) => field.value !== "");
  if (!typing) location.reload();
};
document.addEventListener("visibilitychange", () => void reloadIfUpdated().catch(() => undefined));
// oxlint-disable-next-line effecttsgo/global-timers -- a page-level update check, outside an Effect runtime
setInterval(() => void reloadIfUpdated().catch(() => undefined), 5 * 60_000);

const root = document.getElementById("root");
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
