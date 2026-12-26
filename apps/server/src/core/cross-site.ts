import type { FastifyRequest } from "fastify";

const readOnly = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * True for a write another site makes the browser send (a hidden form, a `no-cors` fetch).
 *
 * Origin is never compared with Host: behind the HTTPS proxy and Vite's `/api` proxy, Host is an internal
 * address that legitimately differs from the page's origin. Instead:
 * - `Sec-Fetch-Site` is computed by the browser against the URL it requested, so proxies do not affect it.
 * - Browsers omit it on plain-HTTP LAN addresses. There, only requests a foreign page cannot send without a
 *   CORS preflight pass (the server never grants one): JSON bodies, PUT/DELETE, or the web client's header.
 * - Without Origin the request does not come from a browser page (scripts, tests).
 */
export function isCrossSiteWrite({ method, headers }: Pick<FastifyRequest, "method" | "headers">): boolean {
  if (readOnly.has(method)) return false;
  const site = headers["sec-fetch-site"];
  if (site) return site !== "same-origin" && site !== "none";
  if (!headers.origin || method !== "POST") return false;
  return !/^application\/json\s*(;|$)/i.test(headers["content-type"] ?? "") && !headers["x-dmsp-client"];
}
