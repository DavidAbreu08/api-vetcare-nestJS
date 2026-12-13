import { Test } from "@nestjs/testing";
import { INestApplication } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { PassportModule } from "@nestjs/passport";
import { ThrottlerModule } from "@nestjs/throttler";
import * as request from "supertest";
import { App } from "supertest/types";
import { DataSource } from "typeorm";
import { configureApiRouting } from "../src/api-routing";
import { HttpResponseModule } from "../src/app/core/http-response.module";
import { UsersService } from "../src/app/users/users.service";
import { EmailService } from "../src/email/email.service";
import { AuthController } from "../src/auth/auth.controller";
import { AuthService } from "../src/auth/auth.service";
import { JwtStrategy } from "../src/auth/strategies/jwt.strategy";
import { RefreshTokenRepository } from "../src/auth/repository/refresh-token.repository";
import { ResetTokenEntityRepository } from "../src/auth/repository/reset-token.repository";

/**
 * Auth v2 smoke over HTTP without a database: public policy, CSRF on cookie routes, idempotent logout and the 401
 * (with cookie clearing) of a refresh without cookie. Session flows with data are covered by
 * src/auth/auth-session.http.spec.ts (in-memory SQL fake).
 */
describe("VetCare auth v2 (e2e)", () => {
  let app: INestApplication<App>;
  const noDatabase = () => { throw new Error("database not expected"); };

  beforeAll(async () => {
    process.env.JWT_SECRET_KEY ??= "e2e-auth-secret";
    const moduleFixture = await Test.createTestingModule({
      imports: [HttpResponseModule, PassportModule, JwtModule.register({ secret: process.env.JWT_SECRET_KEY }), ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }])],
      controllers: [AuthController],
      providers: [
        AuthService, JwtStrategy, RefreshTokenRepository,
        { provide: UsersService, useValue: {} },
        { provide: EmailService, useValue: {} },
        { provide: ResetTokenEntityRepository, useValue: {} },
        { provide: DataSource, useValue: { manager: { query: noDatabase }, transaction: noDatabase } },
      ],
    }).compile();
    app = moduleFixture.createNestApplication();
    configureApiRouting(app);
    await app.init();
  });

  afterAll(async () => { await app?.close(); });

  it("publishes the password policy", async () => {
    const response = await request(app.getHttpServer()).get("/api/vetcare/auth/password-policy").expect(200);
    expect(response.body.result).toMatchObject({ minLength: 12, maxLength: 72, requireLowercase: true, requireUppercase: true, requireDigit: true, requireSymbol: false });
  });

  it("requires X-Requested-With on the cookie routes (403)", async () => {
    await request(app.getHttpServer()).post("/api/vetcare/auth/refresh").expect(403);
    const response = await request(app.getHttpServer()).post("/api/vetcare/auth/logout").expect(403);
    expect(response.body).toMatchObject({ status: 403, errorMetadata: "FORBIDDEN", result: null });
  });

  it("logs out idempotently without a cookie (204) and clears the cookie", async () => {
    const response = await request(app.getHttpServer()).post("/api/vetcare/auth/logout").set("X-Requested-With", "XMLHttpRequest").expect(204);
    expect(String(response.headers["set-cookie"])).toMatch(/^vc_rt=; Path=\/api\/vetcare\/auth;/);
  });

  it("answers 401 and clears the cookie on refresh without a cookie", async () => {
    const response = await request(app.getHttpServer()).post("/api/vetcare/auth/refresh").set("X-Requested-With", "XMLHttpRequest").expect(401);
    expect(response.body).toMatchObject({ status: 401, errorMetadata: "UNAUTHORIZED", result: null });
    expect(String(response.headers["set-cookie"])).toMatch(/^vc_rt=;/);
  });
});
