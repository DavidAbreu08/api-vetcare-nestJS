import { CanActivate, ExecutionContext, Injectable, SetMetadata } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request, Response } from "express";
import { createHash } from "crypto";
import { applicationError } from "src/app/core/exceptions/application-error";
import { ErrorMetadata } from "src/app/core/enums/error-metadata.enum";
import { normalizeEmail } from "src/app/core/catalog";
import { authConfig } from "../auth.config";
import { AuthMessages } from "../auth.messages";

export type AuthRateLimitScope = "login" | "refresh" | "register" | "change-password";
const AUTH_RATE_LIMIT = "vetcare:auth-rate-limit";

/** Applies the per-scope limits of AuthRateLimitGuard (values from authConfig().rateLimits). */
export const AuthRateLimit = (scope: AuthRateLimitScope) => SetMetadata(AUTH_RATE_LIMIT, scope);

type Bucket = { count: number; resetAt: number };
type Rule = { key: string; limit: number; windowMs: number };

/**
 * In-memory fixed windows (per process, like the ThrottlerModule store of the recovery routes). Every request
 * counts, including rejected ones; the per-account failure counters only count failed sign-ins.
 * TODO(scale): each API instance has its own counters (and its own refresh grace window in AuthService), so with N
 * instances a client gets up to N times the limits. Move them to a shared store (e.g. Redis) before scaling out.
 */
const buckets = new Map<string, Bucket>();
let lastSweep = 0;

/** Full scans of expired buckets: every minute, or every second while the map is large (never on every request). */
function sweep(now: number) {
  if (now - lastSweep < (buckets.size < 10_000 ? 60_000 : 1_000)) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key);
}

/** Test seam: number of live counters. */
export function authRateLimitBucketCount(): number {
  return buckets.size;
}

/** Test seam: forgets every counter. */
export function resetAuthRateLimits(): void {
  buckets.clear();
  lastSweep = 0;
}

/**
 * Counts one hit for each rule in order and returns the seconds to wait (Retry-After) when a limit is exceeded, else
 * 0. Stops at the first exceeded rule, so a client over a broad limit (per IP) cannot create further narrower
 * counters (per IP + email) and grow the map.
 */
export function hitRateLimits(rules: Rule[], now: number = Date.now()): number {
  sweep(now);
  for (const rule of rules) {
    let bucket = buckets.get(rule.key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + rule.windowMs };
      buckets.set(rule.key, bucket);
    }
    bucket.count++;
    if (bucket.count > rule.limit) return Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  }
  return 0;
}

/** Fixed-size key part for the normalized email (the guard runs before validation, so its length is unbounded). */
function emailKey(value: unknown): string {
  const email = normalizeEmail(value);
  return createHash("sha256").update(typeof email === "string" ? email : "", "utf8").digest("base64url");
}

const failureKey = (email: unknown) => `login:failures:${emailKey(email)}`;

/**
 * Per-account slowdown (R-32): seconds left in the failed sign-in window of the normalized email when it already holds
 * failuresPerEmail failures, else 0. Does not count. The window is fixed from the first failure: no permanent lock and
 * nothing is written to the account. Unknown and existing emails are treated the same (no enumeration).
 */
export function loginFailureRetryAfter(email: unknown, now: number = Date.now()): number {
  const bucket = buckets.get(failureKey(email));
  if (!bucket || bucket.resetAt <= now) return 0;
  if (bucket.count < authConfig().rateLimits.login.failuresPerEmail) return 0;
  return Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
}

/**
 * Counts one failed sign-in of the normalized email, from any IP. A successful sign-in does not reset it (it would let
 * one IP with the password clear the failures of the others). Keyed by the email hash, like the pair counters, and only
 * reached by requests that passed the per-IP limits, so the map stays bounded.
 */
export function recordLoginFailure(email: unknown, now: number = Date.now()): void {
  sweep(now);
  const key = failureKey(email);
  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + authConfig().rateLimits.login.failureWindowSeconds * 1000 };
    buckets.set(key, bucket);
  }
  bucket.count++;
}

function rulesFor(scope: AuthRateLimitScope, req: Request): Rule[] {
  const limits = authConfig().rateLimits;
  const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";
  switch (scope) {
    case "login": {
      const windowMs = limits.login.windowSeconds * 1000;
      const email = emailKey((req.body as Record<string, unknown> | undefined)?.email);
      return [
        { key: `login:ip:${ip}`, limit: limits.login.perIp, windowMs },
        { key: `login:ip-email:${ip}:${email}`, limit: limits.login.perIpEmail, windowMs },
      ];
    }
    case "refresh":
      return [{ key: `refresh:ip:${ip}`, limit: limits.refresh.perIp, windowMs: limits.refresh.windowSeconds * 1000 }];
    case "register":
      return [{ key: `register:ip:${ip}`, limit: limits.register.perIp, windowMs: limits.register.windowSeconds * 1000 }];
    case "change-password": {
      const userId = (req.user as { id?: string } | undefined)?.id ?? `ip:${ip}`;
      return [{ key: `change-password:user:${userId}`, limit: limits.changePassword.perUser, windowMs: limits.changePassword.windowSeconds * 1000 }];
    }
  }
}

/** 429 TOO_MANY_REQUESTS with Retry-After (seconds) when a limit of the route's scope is exceeded. */
@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const scope = this.reflector.get<AuthRateLimitScope | undefined>(AUTH_RATE_LIMIT, context.getHandler());
    if (!scope) return true;
    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    let retryAfter = hitRateLimits(rulesFor(scope, req));
    if (!retryAfter && scope === "login") retryAfter = loginFailureRetryAfter((req.body as Record<string, unknown> | undefined)?.email);
    if (retryAfter > 0) {
      http.getResponse<Response>().setHeader("Retry-After", String(retryAfter));
      throw applicationError(ErrorMetadata.TOO_MANY_REQUESTS, AuthMessages.TOO_MANY_REQUESTS);
    }
    return true;
  }
}
