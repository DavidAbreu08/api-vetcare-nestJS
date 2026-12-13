// Must stay the first import: forces process.env.TZ = "UTC" before anything creates dates or loads TypeORM.
import "./force-utc";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import * as express from "express";
import { join } from "path";
import { ClassSerializerInterceptor, ValidationPipe } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { setupSwagger } from "./swagger";
import { NestExpressApplication } from "@nestjs/platform-express";
import { parseTrustProxy } from "./trust-proxy";
import { configureApiRouting } from "./api-routing";
import { corsOptions } from "./cors";
import { authConfig } from "./auth/auth.config";

async function bootstrap() {
  // Client IP (req.ip) used by the auth and password recovery rate limits. TRUST_PROXY is the number of proxies in
  // front of the API (default 0); any other value stops the startup before the app is created.
  // TODO(deploy): when the API runs behind a proxy/load balancer/cloud (nginx, IIS ARR, Azure App Service,
  // Cloudflare...), set TRUST_PROXY to the number of proxies in front (usually 1). Without it every user shares the
  // proxy IP, so the per-IP rate limits block sign-in and password recovery for everyone.
  // A proxy in production is likely: validate this on deploy.
  const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  configureApiRouting(app);
  app.set("trust proxy", trustProxy);

  app.use(express.static(join(__dirname, "..", "public")));

  app.useGlobalInterceptors(new ClassSerializerInterceptor(app.get(Reflector)));

  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
    })
  );

  // Credentials (refresh cookie) only for the explicit origin list; also validated by the CSRF guard.
  app.enableCors(corsOptions());
  // Fails fast on malformed AUTH_* settings.
  authConfig();

  setupSwagger(app);
  await app.listen(3000);
}

bootstrap();
