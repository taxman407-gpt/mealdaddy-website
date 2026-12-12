if ("launchQueue" in window) {
  window.launchQueue.setConsumer(({ targetURL }) => {
    if (!targetURL) return;
    const target = new URL(targetURL);
    if (target.origin !== location.origin || !target.pathname.startsWith("/app/")) return;

    // A tap on the app icon resumes the current screen. Explicit links, including
    // account recovery and checkout returns, still reach their intended screen.
    const opensDashboard = /^\/app\/app(?:\.html)?$/.test(target.pathname) && !target.hash &&
      [...target.searchParams.keys()].every(key => key === "release");
    if (!opensDashboard && target.href !== location.href) location.assign(target.href);
  });
}

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  let refreshing = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (refreshing) return;
    refreshing = true;
    location.reload();
  });

  navigator.serviceWorker.register("./service-worker.js", { updateViaCache: "none" })
    .then((registration) => registration.update())
    .catch(() => {
      // Installation is an enhancement; the app remains usable without it.
    });
}
