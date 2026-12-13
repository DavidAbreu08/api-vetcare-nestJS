import type { CookieOptions, Request, Response } from "express";
import { authConfig } from "./auth.config";

/** Name and path of the refresh token cookie (sent by the browser only to the authentication routes). */
export const REFRESH_COOKIE_NAME = "vc_rt";
export const REFRESH_COOKIE_PATH = "/api/vetcare/auth";

/** Refresh tokens are 32 random bytes in base64url (43 characters). */
export const REFRESH_TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

function baseOptions(): CookieOptions {
  return { httpOnly: true, secure: authConfig().cookieSecure, sameSite: "strict", path: REFRESH_COOKIE_PATH };
}

/** HttpOnly; Secure; SameSite=Strict; Path=/api/vetcare/auth; Max-Age = seconds until the session expires. */
export function setRefreshCookie(res: Response, token: string, expiresAt: Date, now: Date = new Date()): void {
  res.cookie(REFRESH_COOKIE_NAME, token, { ...baseOptions(), maxAge: Math.max(0, expiresAt.getTime() - now.getTime()) });
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE_NAME, baseOptions());
}

/** Reads vc_rt from the Cookie header (no cookie-parser dependency); undefined when absent. */
export function readRefreshCookie(req: Request): string | undefined {
  const header = req.headers?.cookie;
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== REFRESH_COOKIE_NAME) continue;
    const value = part.slice(separator + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return undefined;
}
