// Only read URLs returned by the search provider. Public sites outside known ordering
// networks use a public IPv4 destination pinned for the lifetime of the TLS request.
import { resolve4 } from "node:dns/promises";
import { get } from "node:https";
import { isIP } from "node:net";
import { Buffer } from "node:buffer";
const limit = 2_000_000;
const orderingSites = new Set(["allmenus.com","www.allmenus.com","www.doordash.com","www.grubhub.com","www.toasttab.com","order.toasttab.com","www.opendining.net","www.seamless.com","www.ubereats.com","www.clover.com"]);

function publicAddress(ip: string) {
  if (isIP(ip) !== 4) return false;
  const [a,b,c] = ip.split(".").map(Number);
  return a > 0 && a < 224 && ![10,127].includes(a) && !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || b === 0 || (b === 88 && c === 99))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) && !(a === 203 && b === 0 && c === 113);
}

export async function readMenu(urlString: string) {
  try {
    const url = new URL(urlString);
    if (url.protocol !== "https:" || url.username || url.password || url.port || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(url.hostname)) return "";
    const signal = AbortSignal.timeout(6000);
    if (orderingSites.has(url.hostname)) {
      const response = await fetch(url, {signal, redirect:"error", headers:{Accept:"text/html"}});
      if (!response.ok || !response.headers.get("content-type")?.includes("text/html") || !response.body) { await response.body?.cancel(); return ""; }
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let text = "", size = 0;
      while (true) {
        const {value, done} = await reader.read();
        if (done) return text + decoder.decode();
        size += value.length;
        if (size > limit) { await reader.cancel(); return ""; }
        text += decoder.decode(value, {stream:true});
      }
    }
    const addresses = await Promise.race([resolve4(url.hostname), new Promise<string[]>(resolve =>
      signal.addEventListener("abort", () => resolve([]), {once:true}))]);
    if (!addresses.length || !addresses.every(publicAddress) || signal.aborted) return "";
    return await new Promise<string>((resolve) => {
      const request = get({hostname: addresses[0], servername:url.hostname, headers:{Host:url.hostname, Accept:"text/html", "Accept-Encoding":"identity"},
        path:url.pathname+url.search, port:443, agent:false, signal}, response => {
        if (response.statusCode !== 200 || !response.headers["content-type"]?.includes("text/html")) { response.destroy(); resolve(""); return; }
        const parts: Uint8Array[] = [];
        let size = 0;
        response.on("data", chunk => { size += chunk.length; if (size > limit) { response.destroy(); resolve(""); } else parts.push(chunk); });
        response.on("error", () => resolve(""));
        response.on("aborted", () => resolve(""));
        response.on("end", () => resolve(new TextDecoder().decode(Buffer.concat(parts))));
      });
      request.on("error", () => resolve(""));
    });
  } catch { return ""; }
}
