(async () => {
  const label = document.querySelector("[data-founding-availability]");
  if (!label) return;
  try {
    const response = await fetch("https://egbieqvbwniaxgqjzqkp.supabase.co/functions/v1/create-license-checkout", {cache:"no-store"});
    if (!response.ok) return;
    const pool = await response.json();
    if (!Number.isInteger(pool.remaining) || !Number.isInteger(pool.capacity)) return;
    if (pool.soldOut) {
      label.textContent = "The shared founding offer is sold out.";
      for (const link of document.querySelectorAll("[data-founding-link]")) {
        link.removeAttribute("href");
        link.dataset.soldOut = "true";
        link.disabled = true;
        link.setAttribute("aria-disabled","true");
        link.textContent = "Sold out";
      }
    } else if (pool.capacity - pool.remaining >= 500 && !document.querySelector("button[data-founding-link][hidden]")) {
      label.textContent = pool.remaining.toLocaleString() + " founding memberships remain across both plans.";
    }
  } catch { /* Checkout verifies capacity again when reserving a place. */ }
})();
