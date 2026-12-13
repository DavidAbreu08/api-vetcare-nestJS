import { JsonBodyGuard } from "src/app/core/guards/json-body/json-body.guard";
import { GUARDS_METADATA, HTTP_CODE_METADATA } from "@nestjs/common/constants";
import { validate } from "class-validator";
import { plainToInstance } from "class-transformer";
import { corsOptions, corsOrigins, isAllowedOrigin } from "src/cors";
import { UsersController } from "src/app/users/users.controller";
import { CreateUserDto } from "src/app/users/dto/create-user.dto";
import { authConfig } from "./auth.config";
import { hitRateLimits, resetAuthRateLimits, AuthRateLimitGuard } from "./guards/auth-rate-limit.guard";
import { meetsPasswordPolicy, verifyPassword, hashPassword, BCRYPT_COST } from "./password-policy";
import { readRefreshCookie } from "./refresh-cookie";
import * as bcrypt from "bcrypt";

describe("Password policy", () => {
  it("accepts 12-72 characters with lowercase, uppercase and digit; the symbol is optional", () => {
    expect(meetsPasswordPolicy("Abcdefghijk1")).toBe(true);
    expect(meetsPasswordPolicy("Ábcdefghijk1")).toBe(true);
    expect(meetsPasswordPolicy("Abcdefghij1")).toBe(false);
    expect(meetsPasswordPolicy("abcdefghijk1")).toBe(false);
    expect(meetsPasswordPolicy("ABCDEFGHIJK1")).toBe(false);
    expect(meetsPasswordPolicy("Abcdefghijkl")).toBe(false);
    expect(meetsPasswordPolicy(123456789012)).toBe(false);
  });

  it("rejects passwords over 72 characters or over 72 UTF-8 bytes (bcrypt limit) instead of truncating", () => {
    expect(meetsPasswordPolicy(`Aa1${"x".repeat(69)}`)).toBe(true);
    expect(meetsPasswordPolicy(`Aa1${"x".repeat(70)}`)).toBe(false);
    expect(meetsPasswordPolicy(`Aa1${"é".repeat(34)}${"x".repeat(1)}`)).toBe(true);
    expect(meetsPasswordPolicy(`Aa1${"é".repeat(35)}`)).toBe(false);
  });

  it("applies the same rule to registration", async () => {
    const errors = await validate(plainToInstance(CreateUserDto, { name: "Ana", email: "ana@x.pt", password: "Short#1a" }));
    expect(errors.map(error => error.property)).toContain("password");
    expect(await validate(plainToInstance(CreateUserDto, { name: "Ana", email: "ana@x.pt", password: "Abcdefghijk1" }))).toEqual([]);
  });

  it("hashes with bcrypt cost 12 and compares against a dummy hash for unknown accounts", async () => {
    expect(BCRYPT_COST).toBeGreaterThanOrEqual(12);
    const stored = await hashPassword("Abcdefghijk1");
    expect(stored.startsWith("$2b$12$")).toBe(true);
    await expect(verifyPassword("Abcdefghijk1", stored)).resolves.toBe(true);
    await expect(verifyPassword("Abcdefghijk1", null)).resolves.toBe(false);
  }, 20_000);

  it("pads the bcrypt work of older lower-cost hashes to cost 12, so they do not answer faster than unknown emails", async () => {
    const legacy = bcrypt.hashSync("Abcdefghijk1", 10);
    const compare = jest.spyOn(bcrypt, "compare");
    try {
      for (const candidate of ["Abcdefghijk1", "Wrong#Horse1"]) {
        compare.mockClear();
        await expect(verifyPassword(candidate, legacy)).resolves.toBe(candidate === "Abcdefghijk1");
        const work = compare.mock.calls.reduce((sum, [, hashed]) => sum + 2 ** bcrypt.getRounds(hashed as string), 0);
        expect(work).toBe(2 ** BCRYPT_COST);
      }
      compare.mockClear();
      await verifyPassword("Abcdefghijk1", await hashPassword("Abcdefghijk1"));
      expect(compare).toHaveBeenCalledTimes(1);
    } finally {
      compare.mockRestore();
    }
  }, 30_000);
});

describe("CORS origins", () => {
  const original = { cors: process.env.CORS_ORIGINS, frontend: process.env.FRONTEND_URL };
  afterEach(() => {
    process.env.CORS_ORIGINS = original.cors;
    process.env.FRONTEND_URL = original.frontend;
    if (original.cors === undefined) delete process.env.CORS_ORIGINS;
    if (original.frontend === undefined) delete process.env.FRONTEND_URL;
  });

  it("uses the explicit CORS_ORIGINS list with credentials and never *", () => {
    process.env.CORS_ORIGINS = "https://app.example, http://localhost:4200/";
    expect(corsOrigins()).toEqual(["https://app.example", "http://localhost:4200"]);
    expect(corsOptions()).toMatchObject({ credentials: true, origin: ["https://app.example", "http://localhost:4200"] });
    expect(corsOptions().allowedHeaders).toContain("X-Requested-With");
    expect(isAllowedOrigin("https://app.example")).toBe(true);
    expect(isAllowedOrigin("https://evil.example")).toBe(false);
    process.env.CORS_ORIGINS = "*";
    expect(() => corsOrigins()).toThrow(/\*/);
  });

  it("falls back to FRONTEND_URL and then to http://localhost:4200", () => {
    delete process.env.CORS_ORIGINS;
    process.env.FRONTEND_URL = "https://front.example";
    expect(corsOrigins()).toEqual(["https://front.example"]);
    delete process.env.FRONTEND_URL;
    expect(corsOrigins()).toEqual(["http://localhost:4200"]);
  });
});

describe("Auth configuration", () => {
  const original = { ...process.env };
  afterEach(() => { process.env = { ...original }; });

  it("defaults to 15 min access tokens, 30 day sessions and a 10 s grace window", () => {
    for (const key of Object.keys(process.env)) if (key.startsWith("AUTH_")) delete process.env[key];
    expect(authConfig()).toMatchObject({ accessTokenTtlSeconds: 900, refreshTokenTtlDays: 30, refreshGraceSeconds: 10, cookieSecure: true, welcomeTokenTtlHours: 72 });
  });

  it("allows an insecure cookie only outside production and caps the grace window at 10 s", () => {
    process.env.AUTH_COOKIE_SECURE = "false";
    process.env.NODE_ENV = "development";
    expect(authConfig().cookieSecure).toBe(false);
    process.env.NODE_ENV = "production";
    expect(authConfig().cookieSecure).toBe(true);
    process.env.AUTH_REFRESH_GRACE_SECONDS = "11";
    expect(() => authConfig()).toThrow(/AUTH_REFRESH_GRACE_SECONDS/);
    process.env.AUTH_REFRESH_GRACE_SECONDS = "abc";
    expect(() => authConfig()).toThrow(/integer/);
  });
});

describe("Auth rate limits", () => {
  beforeEach(() => resetAuthRateLimits());

  it("counts fixed windows and returns Retry-After in seconds once a limit is exceeded", () => {
    const rule = { key: "k", limit: 2, windowMs: 60_000 };
    expect(hitRateLimits([rule], 0)).toBe(0);
    expect(hitRateLimits([rule], 1_000)).toBe(0);
    expect(hitRateLimits([rule], 30_000)).toBe(30);
    expect(hitRateLimits([rule], 60_000)).toBe(0);
  });

  it("limits public registration per IP", () => {
    const store = UsersController.prototype.store;
    // The JSON body check (415) runs before the registration limit (R-34).
    expect(Reflect.getMetadata(GUARDS_METADATA, store)).toEqual([JsonBodyGuard, AuthRateLimitGuard]);
    expect(Reflect.getMetadata("vetcare:auth-rate-limit", store)).toBe("register");
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, store)).toBe(201);
  });
});

describe("Refresh cookie parsing", () => {
  it("reads vc_rt among other cookies", () => {
    expect(readRefreshCookie({ headers: { cookie: "a=1; vc_rt=abc_-9; b=2" } } as any)).toBe("abc_-9");
    expect(readRefreshCookie({ headers: { cookie: "a=1" } } as any)).toBeUndefined();
    expect(readRefreshCookie({ headers: {} } as any)).toBeUndefined();
  });
});
