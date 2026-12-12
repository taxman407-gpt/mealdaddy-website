// A normal link remains available before installation and in browsers without service workers.
const openAccount = document.getElementById("open-account");
if (openAccount && "serviceWorker" in navigator && "MessageChannel" in window) {
  let pending = false;
  openAccount.addEventListener("click", async event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (pending) return;
    pending = true;

    let port;
    let timer;
    try {
      const deadline = Date.now() + 800;
      const result = await Promise.race([
        new Promise(resolve => { timer = setTimeout(() => resolve("none"), 800); }),
        (async () => {
          const registration = await navigator.serviceWorker.getRegistration("/app/");
          if (!registration?.active || new URL(registration.scope).pathname !== "/app/" || Date.now() >= deadline) return "none";
          const channel = new MessageChannel();
          port = channel.port1;
          const reply = new Promise(resolve => { port.onmessage = e => resolve(e.data?.result); });
          registration.active.postMessage({ type: "focus-open-mealdaddy", deadline }, [channel.port2]);
          return reply;
        })()
      ]);
      if (result === "focused") return;
      if (result === "already-open") {
        const notice = document.getElementById("app-already-open");
        if (notice && typeof notice.showModal === "function") {
          notice.showModal();
          return;
        }
        if (!window.confirm("MealDaddy is already open. Continue in this tab too?")) return;
      }
    } catch { /* Continue through the usual account entry point. */ }
    finally { clearTimeout(timer); port?.close(); pending = false; }
    location.assign(openAccount.href);
  });
}
