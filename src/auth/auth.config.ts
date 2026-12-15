/**
 * Session and rate-limit settings, read from the environment on every call (cheap; lets tests change them).
 * A malformed value throws: main.ts calls authConfig() at startup so a bad deployment fails fast.
 */
export type AuthConfig = {
  /** Access JWT lifetime (AUTH_ACCESS_TOKEN_TTL_SECONDS, default 900 = 15 min). */
  accessTokenTtlSeconds: number;
  /** Absolute refresh session lifetime counted from sign-in (AUTH_REFRESH_TOKEN_TTL_DAYS, default 30). */
  refreshTokenTtlDays: number;
  /** Window in which a just-rotated refresh token still returns the same successor (AUTH_REFRESH_GRACE_SECONDS, 0..10, default 10). */
  refreshGraceSeconds: number;
  /** Secure attribute of the refresh cookie; can only be turned off (AUTH_COOKIE_SECURE=false) outside production. */
  cookieSecure: boolean;
  /** Validity of the "set your password" token of accounts created by staff (AUTH_WELCOME_TOKEN_TTL_HOURS, default 72). */
  welcomeTokenTtlHours: number;
  rateLimits: {
    /**
     * perIp and perIpEmail count every attempt in windowSeconds. failuresPerEmail counts only failed sign-ins of the
     * normalized email from any IP in failureWindowSeconds; above it that email gets 429 until the window ends
     * or its password is reset (clearLoginLimits).
     */
    login: { perIpEmail: number; perIp: number; windowSeconds: number; failuresPerEmail: number; failureWindowSeconds: number };
    refresh: { perIp: number; windowSeconds: number };
    register: { perIp: number; windowSeconds: number };
    changePassword: { perUser: number; windowSeconds: number };
  };
};

function positiveInteger(name: string, fallback: number, max = Number.MAX_SAFE_INTEGER, min = 1): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  if (!/^\d+$/.test(raw.trim())) throw new Error(`${name} must be an integer`);
  const value = Number(raw.trim());
  if (value < min || value > max) throw new Error(`${name} must be between ${min} and ${max}`);
  return value;
}

export function authConfig(): AuthConfig {
  const production = process.env.NODE_ENV === "production";
  return {
    accessTokenTtlSeconds: positiveInteger("AUTH_ACCESS_TOKEN_TTL_SECONDS", 900, 24 * 3600, 30),
    refreshTokenTtlDays: positiveInteger("AUTH_REFRESH_TOKEN_TTL_DAYS", 30, 365),
    refreshGraceSeconds: positiveInteger("AUTH_REFRESH_GRACE_SECONDS", 10, 10, 0),
    cookieSecure: production || process.env.AUTH_COOKIE_SECURE?.trim().toLowerCase() !== "false",
    welcomeTokenTtlHours: positiveInteger("AUTH_WELCOME_TOKEN_TTL_HOURS", 72, 24 * 30),
    rateLimits: {
      login: {
        perIpEmail: positiveInteger("AUTH_LOGIN_LIMIT_PER_IP_EMAIL", 10),
        perIp: positiveInteger("AUTH_LOGIN_LIMIT_PER_IP", 100),
        windowSeconds: positiveInteger("AUTH_LOGIN_WINDOW_SECONDS", 15 * 60),
        failuresPerEmail: positiveInteger("AUTH_LOGIN_FAILURES_PER_EMAIL", 20),
        failureWindowSeconds: positiveInteger("AUTH_LOGIN_FAILURE_WINDOW_SECONDS", 60 * 60),
      },
      refresh: {
        perIp: positiveInteger("AUTH_REFRESH_LIMIT_PER_IP", 60),
        windowSeconds: positiveInteger("AUTH_REFRESH_WINDOW_SECONDS", 60),
      },
      register: {
        perIp: positiveInteger("AUTH_REGISTER_LIMIT_PER_IP", 10),
        windowSeconds: positiveInteger("AUTH_REGISTER_WINDOW_SECONDS", 60 * 60),
      },
      changePassword: {
        perUser: positiveInteger("AUTH_CHANGE_PASSWORD_LIMIT_PER_USER", 10),
        windowSeconds: positiveInteger("AUTH_CHANGE_PASSWORD_WINDOW_SECONDS", 15 * 60),
      },
    },
  };
}
