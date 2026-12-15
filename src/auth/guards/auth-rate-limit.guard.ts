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
/**
 * Sign-ins being handled now, by failure key (see withLoginAttempt). Entries exist only while one is running. resets
 * counts the password resets completed meanwhile (see clearLoginLimits).
 */
const loginAttempts = new Map<string, { running: number; resets: number }>();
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

/** Test seam: number of emails with a sign-in in progress. */
export function loginAttemptsInProgress(): number {
  return loginAttempts.size;
}

/** Test seam: forgets every counter. */
export function resetAuthRateLimits(): void {
  buckets.clear();
  loginAttempts.clear();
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
const PAIR_PREFIX = "login:ip-email:";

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
 * one IP with the password clear the failures of the others); a password reset does (clearLoginLimits). Keyed by the email hash, like the pair counters, and only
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

/**
 * Runs one sign-in of the normalized email holding a slot of its failure limit, so failures of the window plus sign-ins
 * in progress never exceed failuresPerEmail: a parallel burst cannot have more passwords checked than the limit. The
 * check and the reservation are one synchronous step. Without a free slot it throws 429 before running signIn, with
 * the rest of the window as Retry-After, or 1 second when only sign-ins in progress fill the limit.
 *
 * The slot belongs to the work, not to the HTTP connection (a client that disconnects does not free it early), and is
 * released however signIn ends. signIn calls recordFailure for wrong credentials; nothing else counts, so a success or
 * an unrelated error leaves no trace. A failure of a sign-in that was already running when a password reset cleared the
 * email's counters is not counted: it tried the old credentials and would slow the owner down again. Unknown and
 * existing emails are treated the same.
 */
export async function withLoginAttempt<T>(email: unknown, res: Response, signIn: (recordFailure: () => void) => Promise<T>): Promise<T> {
  const key = failureKey(email);
  const now = Date.now();
  const bucket = buckets.get(key);
  const failures = bucket && bucket.resetAt > now ? bucket.count : 0;
  const attempts = loginAttempts.get(key) ?? { running: 0, resets: 0 };
  if (failures + attempts.running >= authConfig().rateLimits.login.failuresPerEmail) {
    throw tooManyRequests(res, loginFailureRetryAfter(email, now) || 1);
  }
  attempts.running++;
  loginAttempts.set(key, attempts);
  const resetsAtStart = attempts.resets;
  try {
    return await signIn(() => {
      if (attempts.resets === resetsAtStart) recordLoginFailure(email);
    });
  } finally {
    attempts.running--;
    if (attempts.running === 0) loginAttempts.delete(key);
  }
}

/**
 * Lifts the sign-in slowdown of one account after its password reset has committed: forgets the failed sign-ins of the
 * email and its per-IP + email counters (from every IP: the reset link may be opened on another device than the one
 * that is blocked). The per-IP counters, other emails and the sign-ins in progress, which keep their slots, are not
 * touched. Like every counter here it only affects this process (see TODO(scale) above).
 */
export function clearLoginLimits(email: string): void {
  const key = failureKey(email);
  buckets.delete(key);
  const attempts = loginAttempts.get(key);
  if (attempts) attempts.resets++;
  const pairSuffix = `:${emailKey(email)}`;
  for (const bucketKey of buckets.keys()) {
    if (bucketKey.startsWith(PAIR_PREFIX) && bucketKey.endsWith(pairSuffix)) buckets.delete(bucketKey);
  }
}

/** The 429 of every auth limit; sets Retry-After (seconds). */
function tooManyRequests(res: Response, retryAfter: number) {
  res.setHeader("Retry-After", String(retryAfter));
  return applicationError(ErrorMetadata.TOO_MANY_REQUESTS, AuthMessages.TOO_MANY_REQUESTS);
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
        { key: `${PAIR_PREFIX}${ip}:${email}`, limit: limits.login.perIpEmail, windowMs },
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
    if (retryAfter > 0) throw tooManyRequests(http.getResponse<Response>(), retryAfter);
    return true;
  }
}
