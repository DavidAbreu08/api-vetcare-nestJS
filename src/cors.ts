import type { CorsOptions } from "@nestjs/common/interfaces/external/cors-options.interface";

const DEFAULT_ORIGIN = "http://localhost:4200";

/**
 * Explicit list of browser origins allowed to call the API with credentials: CORS_ORIGINS (comma separated) or,
 * when unset, FRONTEND_URL (default http://localhost:4200). "*" is refused because credentials are enabled.
 * Origins are compared without a trailing slash.
 */
export function corsOrigins(): string[] {
  const raw = process.env.CORS_ORIGINS?.trim() ? process.env.CORS_ORIGINS : (process.env.FRONTEND_URL ?? DEFAULT_ORIGIN);
  const origins = raw.split(",").map(origin => origin.trim().replace(/\/+$/, "")).filter(Boolean);
  if (origins.includes("*")) throw new Error("CORS_ORIGINS cannot contain * because credentials are allowed");
  return [...new Set(origins)];
}

export function isAllowedOrigin(origin: string): boolean {
  return corsOrigins().includes(origin.replace(/\/+$/, ""));
}

export function corsOptions(): CorsOptions {
  return {
    origin: corsOrigins(),
    credentials: true,
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
    exposedHeaders: ["Retry-After"],
    methods: "GET,HEAD,PUT,PATCH,POST,DELETE",
  };
}
