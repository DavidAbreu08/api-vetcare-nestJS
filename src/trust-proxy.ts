/**
 * Express "trust proxy" from TRUST_PROXY: the number of proxies in front of the API (a non-negative integer).
 * Default 0 (no proxy: req.ip is the socket address). With N, req.ip is the N-th address from the right of
 * X-Forwarded-For, so a client cannot choose its own IP by prepending addresses.
 *
 * Any other value ("true", "false", IP lists, negative or decimal numbers) throws at startup: "true" trusts every hop
 * and lets a client choose its rate-limit key (req.ip) with X-Forwarded-For.
 */
export function parseTrustProxy(raw: string | undefined): number {
  const value = (raw ?? "").trim();
  if (!value) return 0;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error(
      `TRUST_PROXY must be a non-negative integer: the number of proxies in front of the API (0 = none, 1 = one reverse proxy). Received "${value.slice(0, 40)}".`,
    );
  }
  return Number(value);
}
