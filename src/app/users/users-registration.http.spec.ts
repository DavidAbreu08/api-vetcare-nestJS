import "src/force-utc";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as request from "supertest";
import { configureApiRouting } from "src/api-routing";
import { HttpResponseModule } from "src/app/core/http-response.module";
import { PersistenceService } from "src/app/core/persistence/persistence.service";
import { SystemSettingsService } from "src/app/system-settings/system-settings.service";
import { AuthRateLimitGuard, resetAuthRateLimits } from "src/auth/guards/auth-rate-limit.guard";
import { UNSUPPORTED_MEDIA_TYPE_MESSAGE } from "src/app/core/guards/json-body/json-body.guard";
import { UsersEntity } from "./entities/users.entity";
import { UsersBusinessService } from "./users.business.service";
import { UsersController } from "./users.controller";
import { UsersMessages } from "./users.messages";
import { UsersService } from "./users.service";

const PASSWORD = "Correct#Horse1";
const ACCOUNT_KEYS = ["createdAt", "description", "email", "id", "isActive", "name", "nif", "notes", "phone", "profilePictureUrl", "updatedAt", "birthDate"].sort();

/** Public registration (POST /api/vetcare/users) over HTTP with the real business service and an in-memory manager (R-20, R-34). */
describe("POST /users (public registration) over HTTP", () => {
  const originalEnv = { ...process.env };
  let app: INestApplication;
  let rows: Partial<UsersEntity>[];
  const http = () => request(app.getHttpServer());
  const register = (body: Record<string, unknown>) => http().post("/api/vetcare/users").send(body);

  beforeAll(async () => {
    const manager = {
      findOne: jest.fn(async (_entity: unknown, { where }: { where: Record<string, unknown>[] }) =>
        rows.find(row => where.some(clause => Object.entries(clause).every(([key, value]) => (row as any)[key] === value))) ?? null),
      create: jest.fn((_entity: unknown, data: Partial<UsersEntity>) => ({ ...data })),
      save: jest.fn(async (data: Partial<UsersEntity>) => {
        const saved = { ...data, id: `00000000-0000-4000-8000-00000000000${rows.length + 1}`, createdAt: new Date(), updatedAt: new Date() };
        rows.push(saved);
        return saved;
      }),
      insert: jest.fn(async () => undefined),
    };
    const dataSource = { transaction: jest.fn(async (work: (m: unknown) => Promise<unknown>) => work(manager)) };
    const settings = { resolveRoleIds: jest.fn(async () => ["r-client"]) };
    const business = new UsersBusinessService(new PersistenceService(), dataSource as any, {} as any, {} as any, {} as any, settings as any, {} as any, {} as any);
    const module = await Test.createTestingModule({
      imports: [HttpResponseModule],
      controllers: [UsersController],
      providers: [
        AuthRateLimitGuard, PersistenceService,
        { provide: UsersService, useValue: new UsersService(business) },
        { provide: SystemSettingsService, useValue: settings },
      ],
    }).compile();
    app = module.createNestApplication();
    configureApiRouting(app);
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true, forbidUnknownValues: true }));
    await app.init();
  });

  beforeEach(() => {
    rows = [];
    resetAuthRateLimits();
    for (const key of Object.keys(process.env)) if (key.startsWith("AUTH_")) delete process.env[key];
  });

  afterAll(async () => {
    await app?.close();
    process.env = originalEnv;
  });

  it("answers 201 with the created account and no sensitive fields, and does not sign in", async () => {
    const response = await register({ name: " Ana ", email: "Ana@X.pt", password: PASSWORD }).expect(201);
    expect(response.body).toMatchObject({ status: 201, success: true, result: { name: "Ana", email: "ana@x.pt", isActive: true, nif: null } });
    expect(Object.keys(response.body.result).sort()).toEqual(ACCOUNT_KEYS);
    expect(JSON.stringify(response.body)).not.toMatch(/password|hash|token/i);
    expect(response.headers["set-cookie"]).toBeUndefined();
    expect(rows[0].passwordHash).toMatch(/^\$2[aby]\$12\$/);
  });

  it("answers 400 VALIDATION_ERROR for invalid fields or a password outside the policy", async () => {
    for (const body of [{ name: "Ana", email: "not-an-email", password: PASSWORD }, { name: "Ana", email: "ana@x.pt", password: "short" }, { name: "Ana", email: "ana@x.pt" }]) {
      const response = await register(body).expect(400);
      expect(response.body).toMatchObject({ status: 400, success: false, result: null, errorMetadata: "VALIDATION_ERROR" });
    }
    expect(rows).toHaveLength(0);
  });

  it("answers 409 ALREADY_EXISTS for an email already registered (whatever its case)", async () => {
    await register({ name: "Ana", email: "ana@x.pt", password: PASSWORD }).expect(201);
    const response = await register({ name: "Other", email: " ANA@x.pt", password: PASSWORD }).expect(409);
    expect(response.body).toEqual({ status: 409, success: false, friendlyMessage: UsersMessages.EMAIL_OR_NIF_ALREADY_EXISTS, result: null, errorMetadata: "ALREADY_EXISTS" });
    expect(rows).toHaveLength(1);
  });

  it("answers 429 with Retry-After after the per-IP limit", async () => {
    process.env.AUTH_REGISTER_LIMIT_PER_IP = "2";
    await register({ name: "A", email: "a@x.pt", password: PASSWORD }).expect(201);
    await register({ name: "B", email: "b@x.pt", password: "short" }).expect(400);
    const limited = await register({ name: "C", email: "c@x.pt", password: PASSWORD }).expect(429);
    expect(limited.body).toMatchObject({ status: 429, success: false, result: null, errorMetadata: "TOO_MANY_REQUESTS" });
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
    expect(Number(limited.headers["retry-after"])).toBeLessThanOrEqual(3600);
    expect(rows).toHaveLength(1);
  });

  it("answers 415 HTTP_ERROR to urlencoded and multipart bodies before the rate limit and the handler (R-34)", async () => {
    process.env.AUTH_REGISTER_LIMIT_PER_IP = "1";
    const urlencoded = await http().post("/api/vetcare/users").type("form").send({ name: "Ana", email: "ana@x.pt", password: PASSWORD }).expect(415);
    expect(urlencoded.body).toEqual({ status: 415, success: false, friendlyMessage: UNSUPPORTED_MEDIA_TYPE_MESSAGE, result: null, errorMetadata: "HTTP_ERROR" });
    await http().post("/api/vetcare/users").field("name", "Ana").field("email", "ana@x.pt").field("password", PASSWORD).expect(415);
    // Over the parser's size limit: still 415 (R-34).
    const oversized = await http().post("/api/vetcare/users").type("form").send(`name=${"x".repeat(110_000)}`).expect(415);
    expect(oversized.body).toEqual(urlencoded.body);
    expect(rows).toHaveLength(0);
    // The 415s did not use the registration limit.
    await http().post("/api/vetcare/users").set("Content-Type", "application/json; charset=utf-8")
      .send(JSON.stringify({ name: "Ana", email: "ana@x.pt", password: PASSWORD })).expect(201);
  });
});
