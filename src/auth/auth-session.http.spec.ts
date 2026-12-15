import "src/force-utc";
import { INestApplication, Logger, ValidationPipe } from "@nestjs/common";
import { JwtModule, JwtService } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { Test } from "@nestjs/testing";
import { ThrottlerModule } from "@nestjs/throttler";
import * as bcrypt from "bcrypt";
import { compareSync, getRounds, hashSync } from "bcrypt";
import { createHash } from "crypto";
import * as request from "supertest";
import { DataSource, MssqlParameter } from "typeorm";
import { configureApiRouting } from "src/api-routing";
import { HttpResponseModule } from "src/app/core/http-response.module";
import { PersistenceService } from "src/app/core/persistence/persistence.service";
import { UsersBusinessService } from "src/app/users/users.business.service";
import { UsersService } from "src/app/users/users.service";
import { EmailService } from "src/email/email.service";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { AuthMessages } from "./auth.messages";
import { CsrfGuard } from "./guards/csrf.guard";
import { AuthRateLimitGuard, authRateLimitBucketCount, loginAttemptsInProgress, resetAuthRateLimits } from "./guards/auth-rate-limit.guard";
import { RefreshTokenRepository } from "./repository/refresh-token.repository";
import { ResetTokenEntityRepository } from "./repository/reset-token.repository";
import { JwtStrategy } from "./strategies/jwt.strategy";
import { PASSWORD_POLICY } from "./password-policy";
import { authConfig } from "./auth.config";
import { BodyParserMessages } from "src/app/core/filters/body-parser-error";
import { UNSUPPORTED_MEDIA_TYPE_MESSAGE } from "src/app/core/guards/json-body/json-body.guard";

type UserRow = { id: string; email: string; name: string; isActive: boolean; deletedAt: Date | null; passwordHash: string; passwordChangedAt: Date | null; profilePictureUrl: string | null };
type SessionRow = {
  id: string; userId: string; familyId: string; tokenHash: Buffer; createdAt: Date; expiresAt: Date; lastUsedAt: Date | null;
  revokedAt: Date | null; revokedReason: string | null; replacedBy: string | null; userAgent: string | null; ipAddress: string | null;
};
type ResetRow = { userId: string; tokenHash: Buffer; expiresAt: Date; usedAt: Date | null };

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest();
const PASSWORD = "Correct#Horse1";
const NEW_PASSWORD = "Battery#Staple2";
const XHR = { "X-Requested-With": "XMLHttpRequest" };

/**
 * Approximates "=" of SQL Server under Latin1_General_CI_AS: ignores case, width, trailing spaces and the code points
 * without a weight in that collation (NUL, zero width joiner, supplementary characters such as emoji).
 */
const collated = (text: string) => [...text.normalize("NFKC")].filter(char => char !== "\0" && char !== "\u200d" && char.codePointAt(0)! <= 0xffff)
  .join("").toLowerCase().replace(/ +$/, "");

/** In-memory stand-in executing the statements of RefreshTokenRepository, ResetTokenEntityRepository and UsersBusinessService. */
function fakeDatabase() {
  const db = { users: [] as UserRow[], sessions: [] as SessionRow[], resets: [] as ResetRow[] };
  const columns = (r: SessionRow) => ({ id: r.id, user_id: r.userId, family_id: r.familyId, expires_at: r.expiresAt, revoked_at: r.revokedAt, revoked_reason: r.revokedReason, replaced_by: r.replacedBy });
  const live = (u: UserRow) => u.deletedAt === null;
  const manager = {
    query: jest.fn(async (sql: string, typed: MssqlParameter[] = []) => {
      expect(typed.every(p => p instanceof MssqlParameter)).toBe(true);
      const p = typed.map(param => param.value) as any[];
      if (sql.startsWith("SELECT 1 AS [locked] FROM [dbo].[vc_users]")) return db.users.filter(u => u.id === p[0]).map(() => ({ locked: 1 }));
      if (sql === "SELECT [email] FROM [dbo].[vc_users] WHERE [id] = @0") return db.users.filter(u => u.id === p[0]).map(u => ({ email: u.email }));
      if (sql.startsWith("SELECT [password_hash], [is_active] FROM [dbo].[vc_users] WITH (UPDLOCK, ROWLOCK)")) {
        return db.users.filter(u => u.id === p[0] && live(u)).map(u => ({ password_hash: u.passwordHash, is_active: u.isActive }));
      }
      if (sql.startsWith("UPDATE [dbo].[vc_users] SET [password_hash] = @0 OUTPUT")) {
        const user = db.users.find(u => u.id === p[1] && live(u) && u.isActive && u.passwordHash === p[2]);
        if (!user) return [];
        user.passwordHash = p[0];
        return [{ id: user.id }];
      }
      if (sql.startsWith("UPDATE [dbo].[vc_users] SET [password_hash] = @0")) {
        const user = db.users.find(u => u.id === p[2] && live(u) && u.isActive && (p[3] === undefined || u.passwordHash === p[3]));
        if (!user) return [];
        Object.assign(user, { passwordHash: p[0], passwordChangedAt: p[1] });
        return [{ id: user.id }];
      }
      if (sql.startsWith("SELECT [id], [user_id], [family_id]")) return db.sessions.filter(r => r.tokenHash.equals(p[0])).map(columns);
      if (sql.startsWith("INSERT INTO [dbo].[vc_refresh_tokens]")) {
        db.sessions.push({ id: p[0], userId: p[1], familyId: p[2], tokenHash: p[3], createdAt: p[4], expiresAt: p[5], userAgent: p[6], ipAddress: p[7], lastUsedAt: null, revokedAt: null, revokedReason: null, replacedBy: null });
        return undefined;
      }
      if (sql.startsWith("UPDATE [dbo].[vc_refresh_tokens] SET [revoked_at] = @0, [last_used_at] = @0")) {
        const rows = db.sessions.filter(r => r.id === p[3] && r.revokedAt === null);
        rows.forEach(r => Object.assign(r, { revokedAt: p[0], lastUsedAt: p[0], revokedReason: p[1], replacedBy: p[2] }));
        return rows.map(r => ({ id: r.id }));
      }
      if (sql.startsWith("UPDATE [dbo].[vc_refresh_tokens] SET [revoked_at] = @0, [revoked_reason] = @1 WHERE [family_id] = @2")) {
        db.sessions.filter(r => r.familyId === p[2] && r.revokedAt === null).forEach(r => Object.assign(r, { revokedAt: p[0], revokedReason: p[1] }));
        return undefined;
      }
      if (sql.startsWith("UPDATE [dbo].[vc_refresh_tokens] SET [revoked_at] = @0, [revoked_reason] = @1 WHERE [user_id] = @2")) {
        db.sessions.filter(r => r.userId === p[2] && r.revokedAt === null).forEach(r => Object.assign(r, { revokedAt: p[0], revokedReason: p[1] }));
        return undefined;
      }
      if (sql.startsWith("SELECT 1 AS [active] FROM [dbo].[vc_refresh_tokens] WHERE [token_hash] = @0")) {
        return db.sessions.filter(r => r.tokenHash.equals(p[0]) && r.revokedAt === null && r.expiresAt > p[1]).map(() => ({ active: 1 }));
      }
      if (sql.startsWith("SELECT TOP (1) 1 AS [active] FROM [dbo].[vc_refresh_tokens]")) {
        return db.sessions.filter(r => r.familyId === p[0] && r.userId === p[1] && r.revokedAt === null && r.expiresAt > p[2]).map(() => ({ active: 1 }));
      }
      if (sql.startsWith("SELECT [user_id] FROM [dbo].[vc_reset_tokens]")) {
        return db.resets.filter(t => t.tokenHash.equals(p[0]) && t.usedAt === null && t.expiresAt > p[1]).map(t => ({ user_id: t.userId }));
      }
      if (sql.startsWith("UPDATE [dbo].[vc_reset_tokens] SET [used_at] = @0 OUTPUT")) {
        const rows = db.resets.filter(t => t.tokenHash.equals(p[1]) && t.userId === p[2] && t.usedAt === null && t.expiresAt > p[0]);
        rows.forEach(t => (t.usedAt = p[0]));
        return rows.map(() => ({ id: "T" }));
      }
      if (sql.startsWith("UPDATE [dbo].[vc_reset_tokens] SET [used_at] = @0 WHERE [user_id] = @1")) {
        db.resets.filter(t => t.userId === p[1] && t.usedAt === null).forEach(t => (t.usedAt = p[0]));
        return undefined;
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    }),
  };
  const dataSource = { manager, transaction: jest.fn(async (work: (m: unknown) => Promise<unknown>) => work(manager)) };
  const usersRepository = {
    // A copy, like a row read from the database: later writes do not change what a caller already read.
    findOne: jest.fn(async ({ where }: any) => {
      const user = db.users.find(u => live(u) && Object.entries(where).every(([key, value]) => key === "email" ? collated(u.email) === collated(value as string) : (u as any)[key] === value));
      return user ? { ...user } : null;
    }),
  };
  return { db, dataSource, usersRepository };
}

const cookieOf = (response: request.Response): string | undefined => {
  const header = response.headers["set-cookie"] as unknown as string[] | undefined;
  return header?.find(cookie => cookie.startsWith("vc_rt="));
};
const tokenOf = (response: request.Response) => /^vc_rt=([^;]*)/.exec(cookieOf(response) ?? "")?.[1] ?? "";

describe("Auth v2 sessions over HTTP (in-memory database)", () => {
  const originalEnv = { ...process.env };
  let app: INestApplication;
  let fake: ReturnType<typeof fakeDatabase>;
  let flags: { isAdmin: boolean; isEmployee: boolean; isClient: boolean };
  let employeeProfile: { id: string; terminationDate: string | null } | null;
  const http = () => request(app.getHttpServer());

  const addUser = (overrides: Partial<UserRow> = {}) => {
    const user: UserRow = { id: "u-1", email: "ana@x.pt", name: "Ana", isActive: true, deletedAt: null, passwordHash: hashSync(PASSWORD, 4), passwordChangedAt: null, profilePictureUrl: null, ...overrides };
    fake.db.users.push(user);
    return user;
  };
  const login = (email = "ana@x.pt", password = PASSWORD) => http().post("/api/vetcare/auth/login").send({ email, password });
  const refresh = (token?: string) => {
    const pending = http().post("/api/vetcare/auth/refresh").set(XHR);
    return token === undefined ? pending : pending.set("Cookie", `vc_rt=${token}`);
  };
  const me = (accessToken: string) => http().get("/api/vetcare/auth/me").set("Authorization", `Bearer ${accessToken}`);

  beforeAll(async () => {
    process.env.JWT_SECRET_KEY = "auth-session-http-spec-secret";
    process.env.CORS_ORIGINS = "http://localhost:4200";
    process.env.AUTH_COOKIE_SECURE = "false";
    fake = fakeDatabase();
    const employees = { findOne: jest.fn(async () => employeeProfile) };
    const settings = { systemRoleFlags: jest.fn(async () => flags), resolveRoleId: jest.fn(async () => "r-employee") };
    const membership = { activeRolesOf: jest.fn(async () => []) };
    const business = new UsersBusinessService(new PersistenceService(), fake.dataSource as any, fake.usersRepository as any, employees as any, {} as any, settings as any, membership as any, {} as any);
    const module = await Test.createTestingModule({
      imports: [PassportModule, HttpResponseModule, JwtModule.register({ secret: process.env.JWT_SECRET_KEY }), ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }])],
      controllers: [AuthController],
      providers: [
        AuthService, JwtStrategy, CsrfGuard, AuthRateLimitGuard, RefreshTokenRepository, PersistenceService,
        { provide: UsersService, useValue: new UsersService(business) },
        { provide: EmailService, useValue: { sendResetPasswordEmail: jest.fn() } },
        { provide: ResetTokenEntityRepository, useValue: new ResetTokenEntityRepository({ createEntityManager: () => ({}) } as any) },
        { provide: DataSource, useValue: fake.dataSource },
      ],
    }).compile();
    app = module.createNestApplication();
    configureApiRouting(app);
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true, forbidUnknownValues: true }));
    await app.init();
  });

  beforeEach(() => {
    fake.db.users = [];
    fake.db.sessions = [];
    fake.db.resets = [];
    flags = { isAdmin: false, isEmployee: false, isClient: true };
    employeeProfile = null;
    resetAuthRateLimits();
    for (const key of Object.keys(process.env)) if (key.startsWith("AUTH_") && key !== "AUTH_COOKIE_SECURE") delete process.env[key];
  });

  afterAll(async () => {
    await app?.close();
    process.env = originalEnv;
  });

  describe("POST /auth/login", () => {
    it("returns AuthSessionDto and sets the HttpOnly SameSite=Strict refresh cookie on the auth path", async () => {
      addUser();
      const response = await login(" Ana@X.pt ").expect(200);
      expect(response.body).toEqual({
        status: 200, success: true, friendlyMessage: AuthMessages.SIGNED_IN,
        result: {
          accessToken: expect.any(String), tokenType: "Bearer", expiresIn: 900,
          user: { id: "u-1", name: "Ana", email: "ana@x.pt", roles: ["CLIENT"], profilePictureUrl: null, mustChangePassword: false },
        },
      });
      const cookie = cookieOf(response)!;
      expect(cookie).toMatch(/^vc_rt=[A-Za-z0-9_-]{43}; Max-Age=259(1999|2000); Path=\/api\/vetcare\/auth; Expires=.+; HttpOnly; SameSite=Strict$/);
      expect(fake.db.sessions).toHaveLength(1);
      expect(fake.db.sessions[0].tokenHash.equals(sha256(tokenOf(response)))).toBe(true);
      const payload = new JwtService({ secret: process.env.JWT_SECRET_KEY }).verify(response.body.result.accessToken);
      expect(Object.keys(payload).sort()).toEqual(["exp", "iat", "jti", "sid", "sub"]);
      expect(payload).toMatchObject({ sub: "u-1", sid: fake.db.sessions[0].familyId });
    });

    it("lists the system role codes ADMIN, EMPLOYEE, CLIENT in that order", async () => {
      addUser();
      flags = { isAdmin: true, isEmployee: true, isClient: true };
      employeeProfile = { id: "e-1", terminationDate: null };
      expect((await login().expect(200)).body.result.user.roles).toEqual(["ADMIN", "EMPLOYEE", "CLIENT"]);
      // EMPLOYEE requires an active employee profile (same rule as authorization).
      employeeProfile = null;
      expect((await login().expect(200)).body.result.user.roles).toEqual(["ADMIN", "CLIENT"]);
    });

    it("answers the same 401 for an unknown email, a wrong password and an inactive account", async () => {
      addUser();
      addUser({ id: "u-2", email: "off@x.pt", isActive: false });
      const bodies: unknown[] = [];
      for (const [email, password] of [["nobody@x.pt", PASSWORD], ["ana@x.pt", "Wrong#Horse1"], ["off@x.pt", PASSWORD]]) {
        const response = await login(email, password).expect(401);
        expect(cookieOf(response)).toBeUndefined();
        bodies.push(response.body);
      }
      expect(bodies[0]).toEqual({ status: 401, success: false, result: null, errorMetadata: "UNAUTHORIZED", friendlyMessage: AuthMessages.INVALID_CREDENTIALS });
      expect(bodies[1]).toEqual(bodies[0]);
      expect(bodies[2]).toEqual(bodies[0]);
      expect(fake.db.sessions).toHaveLength(0);
    });

    it("answers 400 VALIDATION_ERROR for a missing password", async () => {
      const response = await http().post("/api/vetcare/auth/login").send({ email: "ana@x.pt" }).expect(400);
      expect(response.body).toMatchObject({ errorMetadata: "VALIDATION_ERROR" });
    });

    it("answers 429 with Retry-After after the per IP + email limit", async () => {
      process.env.AUTH_LOGIN_LIMIT_PER_IP_EMAIL = "2";
      addUser();
      await login("ana@x.pt", "Wrong#Horse1").expect(401);
      await login("ana@x.pt", "Wrong#Horse1").expect(401);
      const limited = await login().expect(429);
      expect(limited.body).toMatchObject({ status: 429, errorMetadata: "TOO_MANY_REQUESTS", result: null });
      expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
      expect(Number(limited.headers["retry-after"])).toBeLessThanOrEqual(900);
      // Another email from the same IP is not blocked by the pair limit.
      await login("other@x.pt").expect(401);
    });

    it("applies the pair limit to the normalized email and stops counting new emails once the IP is over its limit", async () => {
      process.env.AUTH_LOGIN_LIMIT_PER_IP_EMAIL = "1";
      process.env.AUTH_LOGIN_LIMIT_PER_IP = "3";
      await login("ana@x.pt", "Wrong#Horse1").expect(401);
      // Case and surrounding spaces do not open a new pair counter.
      expect((await login("  ANA@X.PT ", "Wrong#Horse1").expect(429)).headers["retry-after"]).toBeDefined();
      await login("b@x.pt").expect(401);
      const before = authRateLimitBucketCount();
      // Over the per-IP limit: 429 for any email, and huge distinct emails create no new counters (no memory growth).
      for (let i = 0; i < 20; i++) await login(`${i}${"x".repeat(20_000)}@x.pt`).expect(429);
      expect(authRateLimitBucketCount()).toBe(before);
    });

    describe("per-account failed sign-in limit (R-32)", () => {
      const from = (ip: string, email: string, password: string) =>
        http().post("/api/vetcare/auth/login").set("X-Forwarded-For", ip).send({ email, password });

      beforeAll(() => app.getHttpAdapter().getInstance().set("trust proxy", 1));
      afterAll(() => app.getHttpAdapter().getInstance().set("trust proxy", 0));

      it("defaults to 20 failures per hour, from any IP", () => {
        expect(authConfig().rateLimits.login).toMatchObject({ failuresPerEmail: 20, failureWindowSeconds: 3600 });
      });

      it("answers 429 with Retry-After, even with the right password and from a new IP, once the email has too many failures", async () => {
        process.env.AUTH_LOGIN_FAILURES_PER_EMAIL = "3";
        addUser();
        // Failures spread over IPs: neither the per-IP nor the per-IP + email limit is reached.
        await from("203.0.113.1", "ana@x.pt", "Wrong#Horse1").expect(401);
        await from("203.0.113.2", "ANA@x.pt", "Wrong#Horse1").expect(401);
        await from("203.0.113.3", " ana@x.pt", "Wrong#Horse1").expect(401);
        const limited = await from("198.51.100.9", "ana@x.pt", PASSWORD).expect(429);
        expect(limited.body).toEqual({ status: 429, success: false, friendlyMessage: AuthMessages.TOO_MANY_REQUESTS, result: null, errorMetadata: "TOO_MANY_REQUESTS" });
        expect(Number(limited.headers["retry-after"])).toBeGreaterThan(3500);
        expect(Number(limited.headers["retry-after"])).toBeLessThanOrEqual(3600);
        expect(fake.db.sessions).toHaveLength(0);
        // Other accounts are not affected, and the account itself is not changed.
        await from("198.51.100.9", "other@x.pt", PASSWORD).expect(401);
        expect(fake.db.users[0]).toMatchObject({ isActive: true, passwordHash: expect.any(String) });
      });

      it("is temporary: the email can sign in again once the window has passed", async () => {
        process.env.AUTH_LOGIN_FAILURES_PER_EMAIL = "1";
        addUser();
        const start = Date.now();
        const clock = jest.spyOn(Date, "now").mockReturnValue(start);
        try {
          await from("203.0.113.1", "ana@x.pt", "Wrong#Horse1").expect(401);
          await from("203.0.113.2", "ana@x.pt", PASSWORD).expect(429);
          clock.mockReturnValue(start + 3600 * 1000 + 1);
          await from("203.0.113.2", "ana@x.pt", PASSWORD).expect(200);
        } finally {
          clock.mockRestore();
        }
      });

      it("a successful sign-in does not reset the failures counted from other IPs", async () => {
        process.env.AUTH_LOGIN_FAILURES_PER_EMAIL = "3";
        addUser();
        await from("203.0.113.1", "ana@x.pt", "Wrong#Horse1").expect(401);
        await from("203.0.113.1", "ana@x.pt", "Wrong#Horse1").expect(401);
        await from("198.51.100.9", "ana@x.pt", PASSWORD).expect(200);
        await from("203.0.113.2", "ana@x.pt", "Wrong#Horse1").expect(401);
        await from("198.51.100.9", "ana@x.pt", PASSWORD).expect(429);
      });

      it("answers the same 429 for an unknown email as for an existing one (no enumeration)", async () => {
        process.env.AUTH_LOGIN_FAILURES_PER_EMAIL = "2";
        addUser();
        for (const email of ["ana@x.pt", "nobody@x.pt"]) {
          await from("203.0.113.1", email, "Wrong#Horse1").expect(401);
          await from("203.0.113.2", email, "Wrong#Horse1").expect(401);
        }
        const existing = await from("198.51.100.9", "ana@x.pt", PASSWORD).expect(429);
        const unknown = await from("198.51.100.9", "nobody@x.pt", PASSWORD).expect(429);
        expect(unknown.body).toEqual(existing.body);
        expect(Object.keys(unknown.headers).sort()).toEqual(Object.keys(existing.headers).sort());
        expect(Math.abs(Number(unknown.headers["retry-after"]) - Number(existing.headers["retry-after"]))).toBeLessThanOrEqual(1);
      });

      describe("other spellings that the database collation matches to the same account", () => {
        const spellings = ["ana\0@x.pt", "ana\u{1f600}@x.pt", "a\u200dna@x.pt", "\uff41na@x.pt", "ANA@\uff38.pt"];

        it("answers them like an unknown email: same 401 and the dummy bcrypt comparison only, even with the right password", async () => {
          const { passwordHash } = addUser();
          const unknown = await from("203.0.113.1", "nobody@x.pt", PASSWORD).expect(401);
          const compare = jest.spyOn(bcrypt, "compare");
          try {
            for (const [index, email] of spellings.entries()) {
              compare.mockClear();
              const response = await from(`203.0.113.${index + 2}`, email, PASSWORD).expect(401);
              expect(response.body).toEqual(unknown.body);
              expect(Object.keys(response.headers).sort()).toEqual(Object.keys(unknown.headers).sort());
              expect(compare).toHaveBeenCalledTimes(1);
              expect(compare.mock.calls[0][1]).not.toBe(passwordHash);
              expect(getRounds(compare.mock.calls[0][1] as string)).toBe(12);
            }
          } finally {
            compare.mockRestore();
          }
          expect(fake.db.sessions).toHaveLength(0);
        });

        it("does not give the account more password checks than the limit, and counts each spelling's own failures", async () => {
          process.env.AUTH_LOGIN_FAILURES_PER_EMAIL = "2";
          const { passwordHash } = addUser();
          const compare = jest.spyOn(bcrypt, "compare");
          try {
            for (const email of ["ana@x.pt", ...spellings]) {
              await from("203.0.113.1", email, "Wrong#Horse1").expect(401);
              await from("203.0.113.2", email, "Wrong#Horse1").expect(401);
              await from("203.0.113.3", email, PASSWORD).expect(429);
            }
            expect(compare.mock.calls.filter(([, hash]) => hash === passwordHash)).toHaveLength(2);
          } finally {
            compare.mockRestore();
          }
        });

        it("compares with the normalized stored email: an account stored with capitals or a trailing space can sign in", async () => {
          addUser({ email: "Ana@X.pt " });
          await from("203.0.113.1", "ana@x.pt", PASSWORD).expect(200);
          await from("203.0.113.2", " ANA@x.PT", PASSWORD).expect(200);
        });
      });

      describe("parallel sign-ins", () => {
        let release = () => {};
        // Also after a failed test, so held lookups do not break the following ones.
        afterEach(() => { release(); release = () => {}; });

        /** Holds account lookups until open(), or the end of the test, and reports how many are waiting. */
        const holdLookups = () => {
          const lookup = fake.usersRepository.findOne.getMockImplementation()!;
          let open!: () => void;
          const opened = new Promise<void>(resolve => (open = resolve));
          let waiting = 0;
          fake.usersRepository.findOne.mockImplementation(async args => { waiting++; await opened; return lookup(args); });
          release = () => { open(); fake.usersRepository.findOne.mockImplementation(lookup); };
          return { open, waiting: () => waiting };
        };
        const until = async (condition: () => boolean) => { while (!condition()) await new Promise(resolve => setTimeout(resolve, 5)); };

        it.each(["ana@x.pt", "nobody@x.pt"])("checks no more passwords than the failure limit in a burst of wrong sign-ins (%s)", async email => {
          process.env.AUTH_LOGIN_FAILURES_PER_EMAIL = "3";
          addUser();
          const results = await Promise.all(Array.from({ length: 12 }, (_, i) => from(`203.0.113.${i + 1}`, email, "Wrong#Horse1")));
          expect(results.filter(r => r.status === 401)).toHaveLength(3);
          const limited = results.filter(r => r.status === 429);
          expect(limited).toHaveLength(9);
          for (const response of limited) {
            expect(response.body).toMatchObject({ friendlyMessage: AuthMessages.TOO_MANY_REQUESTS, errorMetadata: "TOO_MANY_REQUESTS" });
            expect(Number(response.headers["retry-after"])).toBeGreaterThan(0);
          }
          expect(loginAttemptsInProgress()).toBe(0);
          const after = await from("198.51.100.9", email, PASSWORD).expect(429);
          expect(Number(after.headers["retry-after"])).toBeGreaterThan(3500);
        });

        it("asks to retry in 1 second while sign-ins in progress fill the limit, and successes leave no failure behind", async () => {
          process.env.AUTH_LOGIN_FAILURES_PER_EMAIL = "2";
          addUser();
          const gate = holdLookups();
          const held = [from("203.0.113.1", "ana@x.pt", PASSWORD), from("203.0.113.2", " ANA@x.pt", PASSWORD)].map(pending => pending.then(r => r));
          await until(() => gate.waiting() === 2);
          expect((await from("203.0.113.3", "ana@x.pt", PASSWORD).expect(429)).headers["retry-after"]).toBe("1");
          gate.open();
          expect((await Promise.all(held)).map(r => r.status)).toEqual([200, 200]);
          expect(loginAttemptsInProgress()).toBe(0);
          for (let i = 0; i < 3; i++) await from("203.0.113.4", "ana@x.pt", PASSWORD).expect(200);
        });

        it("releases the slot without counting a failure when validation, the lookup or the session transaction fails", async () => {
          process.env.AUTH_LOGIN_FAILURES_PER_EMAIL = "1";
          addUser();
          const log = jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
          try {
            for (let i = 0; i < 2; i++) {
              await http().post("/api/vetcare/auth/login").send({ email: "ana@x.pt" }).expect(400);
              fake.usersRepository.findOne.mockRejectedValueOnce(new Error("lookup failed"));
              await from("203.0.113.1", "ana@x.pt", PASSWORD).expect(500);
              fake.dataSource.transaction.mockRejectedValueOnce(new Error("transaction failed"));
              await from("203.0.113.1", "ana@x.pt", PASSWORD).expect(500);
            }
          } finally {
            log.mockRestore();
          }
          expect(loginAttemptsInProgress()).toBe(0);
          await from("203.0.113.1", "ana@x.pt", PASSWORD).expect(200);
        });

        it("keeps the slot while the work runs after the client disconnects", async () => {
          process.env.AUTH_LOGIN_FAILURES_PER_EMAIL = "1";
          addUser();
          const gate = holdLookups();
          const aborted = from("203.0.113.1", "ana@x.pt", "Wrong#Horse1");
          aborted.then(() => undefined, () => undefined);
          await until(() => gate.waiting() === 1);
          aborted.abort();
          await new Promise(resolve => setTimeout(resolve, 50));
          await from("203.0.113.2", "ana@x.pt", "Wrong#Horse1").expect(429);
          gate.open();
          await until(() => loginAttemptsInProgress() === 0);
          await from("203.0.113.2", "ana@x.pt", PASSWORD).expect(429);
        });
      });

      describe("password reset", () => {
        const WRONG = "Wrong#Horse1";
        let issued = 0;
        const reset = (ip: string, resetToken: string) => http().put("/api/vetcare/auth/reset-password").set("X-Forwarded-For", ip)
          .send({ resetToken, newPassword: NEW_PASSWORD, confirmNewPassword: NEW_PASSWORD });
        const resetToken = (userId = "u-1") => {
          const token = String(++issued).padStart(64, "0");
          fake.db.resets.push({ userId, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 3_600_000), usedAt: null });
          return token;
        };

        it.each([
          ["IP + email", "2", "20"],
          ["failed sign-ins", "20", "2"],
          ["both", "2", "2"],
        ])("lifts the 429 of the %s limit: the owner signs in at once from the IP that failed", async (_limit, perIpEmail, failures) => {
          process.env.AUTH_LOGIN_LIMIT_PER_IP_EMAIL = perIpEmail;
          process.env.AUTH_LOGIN_FAILURES_PER_EMAIL = failures;
          addUser();
          await from("192.0.2.1", "ana@x.pt", WRONG).expect(401);
          await from("192.0.2.1", "ana@x.pt", WRONG).expect(401);
          await from("192.0.2.1", "ana@x.pt", PASSWORD).expect(429);
          await reset("192.0.2.1", resetToken()).expect(200);
          await from("192.0.2.1", "ana@x.pt", NEW_PASSWORD).expect(200);
        });

        it("uses the normalized stored email, also when the link is opened on another device", async () => {
          process.env.AUTH_LOGIN_LIMIT_PER_IP_EMAIL = "1";
          process.env.AUTH_LOGIN_FAILURES_PER_EMAIL = "1";
          addUser({ email: "Ana@X.pt " });
          await from("192.0.2.1", "ana@x.pt", WRONG).expect(401);
          await from("192.0.2.1", "ana@x.pt", WRONG).expect(429);
          await reset("198.51.100.20", resetToken()).expect(200);
          await from("192.0.2.1", "ANA@x.pt", NEW_PASSWORD).expect(200);
        });

        it("clears nothing when the reset is refused or its transaction fails at the commit", async () => {
          process.env.AUTH_LOGIN_FAILURES_PER_EMAIL = "1";
          const user = addUser();
          const passwordHash = user.passwordHash;
          await from("192.0.2.2", "ana@x.pt", WRONG).expect(401);
          await reset("192.0.2.2", "f".repeat(64)).expect(400);
          await from("192.0.2.2", "ana@x.pt", PASSWORD).expect(429);

          const log = jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
          try {
            fake.dataSource.transaction.mockImplementationOnce(async work => {
              await work(fake.dataSource.manager);
              user.passwordHash = passwordHash;
              throw new Error("commit failed");
            });
            await reset("192.0.2.2", resetToken()).expect(500);
          } finally {
            log.mockRestore();
          }
          await from("192.0.2.2", "ana@x.pt", PASSWORD).expect(429);
        });

        it("keeps the counters of other emails and the per-IP limit", async () => {
          process.env.AUTH_LOGIN_LIMIT_PER_IP = "5";
          process.env.AUTH_LOGIN_LIMIT_PER_IP_EMAIL = "1";
          addUser();
          await from("192.0.2.3", "ana@x.pt", WRONG).expect(401);
          await from("192.0.2.3", "other@x.pt", WRONG).expect(401);
          await reset("192.0.2.3", resetToken()).expect(200);
          await from("192.0.2.3", "other@x.pt", WRONG).expect(429);
          await from("192.0.2.3", "ana@x.pt", NEW_PASSWORD).expect(200);
          await from("192.0.2.3", "third@x.pt", WRONG).expect(401);
          // Sixth attempt of the IP.
          await reset("192.0.2.3", resetToken()).expect(200);
          await from("192.0.2.3", "ana@x.pt", NEW_PASSWORD).expect(429);
        });

        it("does not count a failure that started before the reset and ends after it, but keeps its slot until then", async () => {
          process.env.AUTH_LOGIN_FAILURES_PER_EMAIL = "1";
          addUser();
          const lookup = fake.usersRepository.findOne.getMockImplementation()!;
          let open!: () => void;
          const opened = new Promise<void>(resolve => (open = resolve));
          let waiting = false;
          fake.usersRepository.findOne.mockImplementationOnce(async args => { waiting = true; await opened; return lookup(args); });
          try {
            const old = from("192.0.2.4", "ana@x.pt", WRONG).then(response => response);
            while (!waiting) await new Promise(resolve => setTimeout(resolve, 5));
            await reset("192.0.2.4", resetToken()).expect(200);
            expect(loginAttemptsInProgress()).toBe(1);
            expect((await from("192.0.2.4", "ana@x.pt", NEW_PASSWORD).expect(429)).headers["retry-after"]).toBe("1");
            open();
            expect((await old).status).toBe(401);
          } finally {
            open();
          }
          expect(loginAttemptsInProgress()).toBe(0);
          await from("192.0.2.4", "ana@x.pt", NEW_PASSWORD).expect(200);
          // Failures that start after the reset count as usual.
          await from("192.0.2.4", "ana@x.pt", WRONG).expect(401);
          await from("192.0.2.4", "ana@x.pt", NEW_PASSWORD).expect(429);
        });
      });

      it("keeps one counter per normalized email (hashed key) and none for requests rejected by validation", async () => {
        process.env.AUTH_LOGIN_FAILURES_PER_EMAIL = "5";
        const before = authRateLimitBucketCount();
        await from("203.0.113.1", "ana@x.pt", "Wrong#Horse1").expect(401);
        // ip, ip + email and the failure counter.
        expect(authRateLimitBucketCount()).toBe(before + 3);
        await from("203.0.113.2", "  ANA@X.PT ", "Wrong#Horse1").expect(401);
        // A new IP and pair, but the same failure counter.
        expect(authRateLimitBucketCount()).toBe(before + 5);
        // A huge email is a 400 before the service: it counts per IP and pair (hashed), never as a failure.
        await from("203.0.113.3", `${"x".repeat(20_000)}@x.pt`, "Wrong#Horse1").expect(400);
        expect(authRateLimitBucketCount()).toBe(before + 7);
      });
    });
  });

  describe("bcrypt cost upgrade on sign-in", () => {
    it("re-hashes an older lower-cost hash at cost 12 without touching password_changed_at or the sessions", async () => {
      const changedAt = new Date("2026-01-01T00:00:00Z");
      addUser({ passwordHash: hashSync(PASSWORD, 4), passwordChangedAt: changedAt });
      const first = await login().expect(200);
      expect(getRounds(fake.db.users[0].passwordHash)).toBe(12);
      expect(compareSync(PASSWORD, fake.db.users[0].passwordHash)).toBe(true);
      expect(fake.db.users[0].passwordChangedAt).toBe(changedAt);
      // The session and access token issued in the same sign-in, and the following ones, keep working.
      await me(first.body.result.accessToken).expect(200);
      const upgraded = fake.db.users[0].passwordHash;
      const second = await login().expect(200);
      expect(fake.db.users[0].passwordHash).toBe(upgraded);
      expect(fake.db.sessions.every(row => row.revokedAt === null)).toBe(true);
      await refresh(tokenOf(first)).expect(200);
      await me(second.body.result.accessToken).expect(200);
    });

    it("does not re-hash on a failed sign-in", async () => {
      const legacy = hashSync(PASSWORD, 4);
      addUser({ passwordHash: legacy });
      await login("ana@x.pt", "Wrong#Horse1").expect(401);
      expect(fake.db.users[0].passwordHash).toBe(legacy);
    });

    it("concurrent sign-ins of an older account all succeed while one of them upgrades the hash", async () => {
      addUser({ passwordHash: hashSync(PASSWORD, 4) });
      const results = await Promise.all([login(), login(), login()]);
      expect(results.map(r => r.status)).toEqual([200, 200, 200]);
      expect(getRounds(fake.db.users[0].passwordHash)).toBe(12);
      expect(fake.db.sessions).toHaveLength(3);
    });
  });

  describe("POST /auth/refresh", () => {
    it("rotates the refresh token in the same session and returns a new access token", async () => {
      addUser();
      const first = await login().expect(200);
      const rotated = await refresh(tokenOf(first)).expect(200);
      expect(rotated.body.result).toMatchObject({ tokenType: "Bearer", user: { id: "u-1" } });
      expect(tokenOf(rotated)).not.toBe(tokenOf(first));
      const [old, successor] = fake.db.sessions;
      expect(old).toMatchObject({ revokedReason: "ROTATED", replacedBy: successor.id, lastUsedAt: expect.any(Date) });
      expect(successor).toMatchObject({ familyId: old.familyId, expiresAt: old.expiresAt, revokedAt: null });
      await me(rotated.body.result.accessToken).expect(200);
    });

    it("returns the same successor within the grace window, then treats reuse as theft and revokes the session", async () => {
      addUser();
      const first = await login().expect(200);
      const t1 = tokenOf(first);
      const rotated = await refresh(t1).expect(200);
      const concurrent = await refresh(t1).expect(200);
      expect(tokenOf(concurrent)).toBe(tokenOf(rotated));
      expect(fake.db.sessions).toHaveLength(2);

      // Outside the grace window the same token is a reuse: 401, cookie cleared, whole family revoked.
      fake.db.sessions[0].revokedAt = new Date(Date.now() - 11_000);
      const reuse = await refresh(t1).expect(401);
      expect(cookieOf(reuse)).toMatch(/^vc_rt=; Path=\/api\/vetcare\/auth; Expires=Thu, 01 Jan 1970/);
      expect(fake.db.sessions[1]).toMatchObject({ revokedReason: "REUSE_DETECTED" });
      await refresh(tokenOf(rotated)).expect(401);
      // Access tokens of the revoked session stop working at once.
      await me(rotated.body.result.accessToken).expect(401);
      await me(first.body.result.accessToken).expect(401);
    });

    it("answers 401 and clears the cookie without a cookie, for an unknown or expired token and for an inactive account", async () => {
      const user = addUser();
      const missing = await refresh().expect(401);
      expect(missing.body).toMatchObject({ errorMetadata: "UNAUTHORIZED", friendlyMessage: AuthMessages.INVALID_SESSION });
      expect(cookieOf(missing)).toMatch(/^vc_rt=;/);
      expect(cookieOf(await refresh("A".repeat(43)).expect(401))).toMatch(/^vc_rt=;/);

      const expired = tokenOf(await login().expect(200));
      fake.db.sessions[0].expiresAt = new Date(Date.now() - 1000);
      expect(cookieOf(await refresh(expired).expect(401))).toMatch(/^vc_rt=;/);

      const active = tokenOf(await login().expect(200));
      user.isActive = false;
      expect(cookieOf(await refresh(active).expect(401))).toMatch(/^vc_rt=;/);
    });

    it("answers 403 without X-Requested-With or from an origin outside CORS_ORIGINS", async () => {
      addUser();
      const token = tokenOf(await login().expect(200));
      const noHeader = await http().post("/api/vetcare/auth/refresh").set("Cookie", `vc_rt=${token}`).expect(403);
      expect(noHeader.body).toMatchObject({ errorMetadata: "FORBIDDEN", friendlyMessage: AuthMessages.CSRF_HEADER_REQUIRED });
      await refresh(token).set("Origin", "https://evil.example").expect(403);
      await refresh(token).set("Origin", "http://localhost:4200").expect(200);
    });

    it("answers 429 with Retry-After after the per-IP limit", async () => {
      process.env.AUTH_REFRESH_LIMIT_PER_IP = "1";
      await refresh().expect(401);
      const limited = await refresh().expect(429);
      expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    });
  });

  describe("JSON-only bodies (R-34)", () => {
    const unsupported = { status: 415, success: false, friendlyMessage: UNSUPPORTED_MEDIA_TYPE_MESSAGE, result: null, errorMetadata: "HTTP_ERROR" };

    it("answers 415 HTTP_ERROR to a sign-in sent as urlencoded, multipart, text or without Content-Type, before the rate limit", async () => {
      process.env.AUTH_LOGIN_LIMIT_PER_IP = "1";
      addUser();
      const urlencoded = await http().post("/api/vetcare/auth/login").type("form").send({ email: "ana@x.pt", password: PASSWORD }).expect(415);
      expect(urlencoded.body).toEqual(unsupported);
      const multipart = await http().post("/api/vetcare/auth/login").field("email", "ana@x.pt").field("password", PASSWORD).expect(415);
      expect(multipart.body).toEqual(unsupported);
      await http().post("/api/vetcare/auth/login").set("Content-Type", "text/plain").send(JSON.stringify({ email: "ana@x.pt", password: PASSWORD })).expect(415);
      const untyped = http().post("/api/vetcare/auth/login");
      untyped.unset("Content-Type");
      await untyped.send(Buffer.from(JSON.stringify({ email: "ana@x.pt", password: PASSWORD }))).expect(415);
      expect(fake.db.sessions).toHaveLength(0);
      // JSON, with or without charset, is handled normally (and the 415s did not use the per-IP limit).
      await http().post("/api/vetcare/auth/login").set("Content-Type", "application/json; charset=utf-8")
        .send(JSON.stringify({ email: "ana@x.pt", password: PASSWORD })).expect(200);
    });

    it("applies to the other auth routes with a body", async () => {
      await http().post("/api/vetcare/auth/forgot-password").type("form").send({ email: "ana@x.pt" }).expect(415);
      await http().put("/api/vetcare/auth/reset-password").type("form").send({ resetToken: "x", newPassword: PASSWORD, confirmNewPassword: PASSWORD }).expect(415);
      await http().post("/api/vetcare/auth/refresh").set(XHR).type("form").send({ a: "1" }).expect(415);
    });

    it("answers 415, not 500 or 413, to a non-JSON body that the body parser itself refuses", async () => {
      const oversized = `email=ana@x.pt&password=${"x".repeat(110_000)}`;
      for (const path of ["login", "LOGIN/", "login?a=1", "forgot-password"]) {
        expect((await http().post(`/api/vetcare/auth/${path}`).type("form").send(oversized).expect(415)).body).toEqual(unsupported);
      }
      expect((await http().post("/api/vetcare/auth/login").set("Content-Type", "application/x-www-form-urlencoded; charset=utf-16").send("a=1").expect(415)).body).toEqual(unsupported);
      expect((await http().post("/api/vetcare/auth/login").type("form").set("Content-Encoding", "secret").send("a=1").expect(415)).body).toEqual(unsupported);
    });

    it("answers a safe 4xx to a JSON body that the body parser refuses", async () => {
      const json = (headers: Record<string, string>, body: string) =>
        http().post("/api/vetcare/auth/login").set({ "Content-Type": "application/json", ...headers }).send(body);
      const body = JSON.stringify({ email: "ana@x.pt", password: PASSWORD });
      const answer = (status: number, friendlyMessage: string) =>
        ({ status, success: false, result: null, friendlyMessage, errorMetadata: status === 400 ? "INVALID_VALUE" : "HTTP_ERROR" });
      expect((await json({ "Content-Type": "application/json; charset=iso-8859-1" }, body).expect(415)).body).toEqual(answer(415, BodyParserMessages.UNSUPPORTED_ENCODING));
      expect((await json({ "Content-Encoding": "secret" }, body).expect(415)).body).toEqual(answer(415, BodyParserMessages.UNSUPPORTED_ENCODING));
      expect((await json({}, JSON.stringify({ email: "x".repeat(110_000) })).expect(413)).body).toEqual(answer(413, BodyParserMessages.TOO_LARGE));
      for (const encoding of ["gzip", "br"]) {
        expect((await json({ "Content-Encoding": encoding }, body).expect(400)).body).toEqual(answer(400, BodyParserMessages.MALFORMED));
      }
      // The parser's own message would quote the body.
      expect((await json({}, '{"password":Secret').expect(400)).body).toEqual(answer(400, BodyParserMessages.MALFORMED));
    });

    it("accepts refresh, logout and logout-all without a body or Content-Type, as the frontend sends them", async () => {
      addUser();
      const session = await login().expect(200);
      const noBody = (path: string) => http().post(`/api/vetcare/auth/${path}`).set(XHR);
      const refreshed = await noBody("refresh").set("Cookie", `vc_rt=${tokenOf(session)}`).expect(200);
      expect(refreshed.request.getHeader("Content-Type")).toBeUndefined();
      const again = await noBody("refresh").set("Content-Length", "0").set("Cookie", `vc_rt=${tokenOf(refreshed)}`).expect(200);
      await noBody("logout").set("Cookie", `vc_rt=${tokenOf(again)}`).expect(204);
      const other = await login().expect(200);
      await http().post("/api/vetcare/auth/logout-all").set("Authorization", `Bearer ${other.body.result.accessToken}`).expect(204);
      // An empty body with a non-JSON Content-Type has no body to reject either.
      await noBody("logout").set("Content-Type", "text/plain").set("Content-Length", "0").expect(204);
    });
  });

  describe("POST /auth/logout and /auth/logout-all", () => {
    it("revokes the session and clears the cookie; idempotent without or with an invalid cookie", async () => {
      addUser();
      const session = await login().expect(200);
      const out = await http().post("/api/vetcare/auth/logout").set(XHR).set("Cookie", `vc_rt=${tokenOf(session)}`).expect(204);
      expect(out.text).toBe("");
      expect(cookieOf(out)).toMatch(/^vc_rt=;/);
      expect(fake.db.sessions[0]).toMatchObject({ revokedReason: "LOGOUT" });
      await me(session.body.result.accessToken).expect(401);
      await http().post("/api/vetcare/auth/logout").set(XHR).set("Cookie", `vc_rt=${tokenOf(session)}`).expect(204);
      await http().post("/api/vetcare/auth/logout").set(XHR).expect(204);
      await http().post("/api/vetcare/auth/logout").set(XHR).set("Cookie", "vc_rt=garbage").expect(204);
    });

    it("answers 403 without X-Requested-With", async () => {
      await http().post("/api/vetcare/auth/logout").expect(403);
    });

    it("logout-all revokes every session of the account", async () => {
      addUser();
      const a = await login().expect(200);
      const b = await login().expect(200);
      const out = await http().post("/api/vetcare/auth/logout-all").set("Authorization", `Bearer ${a.body.result.accessToken}`).expect(204);
      expect(cookieOf(out)).toMatch(/^vc_rt=;/);
      expect(fake.db.sessions.every(row => row.revokedReason === "LOGOUT_ALL")).toBe(true);
      await me(b.body.result.accessToken).expect(401);
      await refresh(tokenOf(b)).expect(401);
      await http().post("/api/vetcare/auth/logout-all").expect(401);
    });
  });

  describe("GET /auth/me and access tokens", () => {
    it("returns AuthUserDto", async () => {
      addUser({ profilePictureUrl: "https://cdn/x.png" });
      const session = await login().expect(200);
      const response = await me(session.body.result.accessToken).expect(200);
      expect(response.body.result).toEqual({ id: "u-1", name: "Ana", email: "ana@x.pt", roles: ["CLIENT"], profilePictureUrl: "https://cdn/x.png", mustChangePassword: false });
    });

    it("answers 401 (never 403 or 500) for expired, malformed and sid-less tokens", async () => {
      addUser();
      const jwt = new JwtService({ secret: process.env.JWT_SECRET_KEY });
      await me(jwt.sign({ sub: "u-1", sid: "f", exp: 1 })).expect(401);
      await me("not-a-jwt").expect(401);
      await me(jwt.sign({ sub: "u-1" })).expect(401);
    });

    it("a deactivated account loses access with its current access token", async () => {
      const user = addUser();
      const session = await login().expect(200);
      user.isActive = false;
      await me(session.body.result.accessToken).expect(401);
    });

    it("reflects a role change on the next request with the same access token (R-07)", async () => {
      addUser();
      const session = await login().expect(200);
      expect(session.body.result.user.roles).toEqual(["CLIENT"]);
      flags = { isAdmin: true, isEmployee: false, isClient: false };
      expect((await me(session.body.result.accessToken).expect(200)).body.result.roles).toEqual(["ADMIN"]);
    });
  });

  describe("POST /auth/change-password", () => {
    const change = (accessToken: string, body: object) =>
      http().post("/api/vetcare/auth/change-password").set("Authorization", `Bearer ${accessToken}`).send(body);

    it("revokes every other session and returns a new one with a new cookie", async () => {
      addUser();
      const current = await login().expect(200);
      const other = await login().expect(200);
      const response = await change(current.body.result.accessToken, { oldPassword: PASSWORD, newPassword: NEW_PASSWORD, confirmNewPassword: NEW_PASSWORD }).expect(200);
      expect(response.body.result).toMatchObject({ accessToken: expect.any(String), tokenType: "Bearer", user: { id: "u-1" } });
      expect(cookieOf(response)).toMatch(/^vc_rt=[A-Za-z0-9_-]{43};/);
      await me(response.body.result.accessToken).expect(200);
      await me(other.body.result.accessToken).expect(401);
      await me(current.body.result.accessToken).expect(401);
      await refresh(tokenOf(other)).expect(401);
      await refresh(tokenOf(response)).expect(200);
    });

    it("answers 400 INVALID_VALUE for a wrong current password and keeps the session", async () => {
      addUser();
      const session = await login().expect(200);
      const response = await change(session.body.result.accessToken, { oldPassword: "Wrong#Horse1", newPassword: NEW_PASSWORD, confirmNewPassword: NEW_PASSWORD }).expect(400);
      expect(response.body).toMatchObject({ errorMetadata: "INVALID_VALUE", friendlyMessage: AuthMessages.INVALID_OLD_PASSWORD });
      await me(session.body.result.accessToken).expect(200);
    });

    it("answers 400 VALIDATION_ERROR for a password outside the policy (too short, over 72 bytes)", async () => {
      addUser();
      const session = await login().expect(200);
      for (const newPassword of ["Short#1a", `Aa1${"é".repeat(35)}`]) {
        const response = await change(session.body.result.accessToken, { oldPassword: PASSWORD, newPassword, confirmNewPassword: newPassword }).expect(400);
        expect(response.body.errorMetadata).toBe("VALIDATION_ERROR");
      }
    });
  });

  describe("PUT /auth/reset-password", () => {
    it("revokes every session of the account and answers without session data", async () => {
      addUser();
      const session = await login().expect(200);
      const token = "c".repeat(64);
      fake.db.resets.push({ userId: "u-1", tokenHash: sha256(token), expiresAt: new Date(Date.now() + 3_600_000), usedAt: null });
      const response = await http().put("/api/vetcare/auth/reset-password").send({ resetToken: token, newPassword: NEW_PASSWORD, confirmNewPassword: NEW_PASSWORD }).expect(200);
      expect(response.body.result).toBeNull();
      expect(cookieOf(response)).toBeUndefined();
      expect(fake.db.sessions[0]).toMatchObject({ revokedReason: "PASSWORD_RESET" });
      await me(session.body.result.accessToken).expect(401);
      await http().put("/api/vetcare/auth/reset-password").send({ resetToken: token, newPassword: NEW_PASSWORD, confirmNewPassword: NEW_PASSWORD }).expect(400);
    });
  });

  it("POST /auth/forgot-password answers 429 with Retry-After once the per-IP limit is exceeded (R-24)", async () => {
    for (let i = 0; i < 5; i++) await http().post("/api/vetcare/auth/forgot-password").send({ email: `n${i}@x.pt` }).expect(202);
    const limited = await http().post("/api/vetcare/auth/forgot-password").send({ email: "n@x.pt" }).expect(429);
    expect(limited.body).toMatchObject({ status: 429, errorMetadata: "TOO_MANY_REQUESTS", result: null });
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
  });

  it("GET /auth/password-policy publishes the server policy", async () => {
    const response = await http().get("/api/vetcare/auth/password-policy").expect(200);
    expect(response.body.result).toEqual({ ...PASSWORD_POLICY });
    expect(response.body.result).toEqual({ minLength: 12, maxLength: 72, maxBytes: 72, requireLowercase: true, requireUppercase: true, requireDigit: true, requireSymbol: false });
  });
});
