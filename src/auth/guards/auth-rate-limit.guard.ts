import { CanActivate, ExecutionContext, Injectable, SetMetadata } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request, Response } from "express";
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
 * counts, including rejected ones. A deployment with several instances needs a shared store [não verificado].
 */
const buckets = new Map<string, Bucket>();
let lastSweep = 0;

function sweep(now: number) {
  if (now - lastSweep < 60_000 && buckets.size < 10_000) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key);
}

/** Test seam: forgets every counter. */
export function resetAuthRateLimits(): void {
  buckets.clear();
  lastSweep = 0;
}

/** Counts one hit for every rule; returns the seconds to wait (Retry-After) when any limit is exceeded, else 0. */
export function hitRateLimits(rules: Rule[], now: number = Date.now()): number {
  sweep(now);
  let retryAfter = 0;
  for (const rule of rules) {
    let bucket = buckets.get(rule.key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + rule.windowMs };
      buckets.set(rule.key, bucket);
    }
    bucket.count++;
    if (bucket.count > rule.limit) retryAfter = Math.max(retryAfter, Math.ceil((bucket.resetAt - now) / 1000));
  }
  return retryAfter;
}

function rulesFor(scope: AuthRateLimitScope, req: Request): Rule[] {
  const limits = authConfig().rateLimits;
  const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";
  switch (scope) {
    case "login": {
      const windowMs = limits.login.windowSeconds * 1000;
      const email = normalizeEmail((req.body as Record<string, unknown> | undefined)?.email);
      const rules: Rule[] = [{ key: `login:ip:${ip}`, limit: limits.login.perIp, windowMs }];
      rules.push({ key: `login:ip-email:${ip}:${typeof email === "string" ? email : ""}`, limit: limits.login.perIpEmail, windowMs });
      return rules;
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
    const retryAfter = hitRateLimits(rulesFor(scope, http.getRequest<Request>()));
    if (retryAfter > 0) {
      http.getResponse<Response>().setHeader("Retry-After", String(retryAfter));
      throw applicationError(ErrorMetadata.TOO_MANY_REQUESTS, AuthMessages.TOO_MANY_REQUESTS);
    }
    return true;
  }
}
