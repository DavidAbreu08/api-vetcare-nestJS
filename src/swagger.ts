import { INestApplication, Logger } from "@nestjs/common";
import type * as Swagger from "@nestjs/swagger";
import type { OpenAPIObject } from "@nestjs/swagger/dist/interfaces/open-api-spec.interface";
import { prepareSwaggerDocument, SWAGGER_TAGS } from "./swagger-document";

/** Optional local documentation; does not modify guards or application routes. */
export function setupSwagger(app: INestApplication): void {
  const enabled = process.env.SWAGGER_ENABLED === "true" ||
    (process.env.SWAGGER_ENABLED !== "false" && process.env.NODE_ENV !== "production");
  if (!enabled) return;

  let swagger: typeof Swagger;
  try {
    swagger = require("@nestjs/swagger") as typeof Swagger;
  } catch (error: unknown) {
    if ((error as { code?: string })?.code !== "MODULE_NOT_FOUND") throw error;
    Logger.warn("Swagger unavailable. Restore the declared dependencies with npm ci to enable /docs.", "Swagger");
    return;
  }

  const document = createSwaggerDocument(app, swagger);
  swagger.SwaggerModule.setup("docs", app, document, {
    useGlobalPrefix: false,
    jsonDocumentUrl: "/docs-json",
    swaggerOptions: { persistAuthorization: false, operationsSorter: "alpha", docExpansion: "list", displayRequestDuration: true },
  });
  Logger.log("Documentation: http://localhost:3000/docs", "Swagger");
}

/** Builds the OpenAPI document served at /docs-json; also used by src/scripts/export-openapi.ts. */
export function createSwaggerDocument(app: INestApplication, swagger: typeof Swagger): OpenAPIObject {
  const builder = new swagger.DocumentBuilder()
    .setTitle("VetCare API")
    .setDescription("Veterinary clinic management. Operations are grouped by domain. Sign in at POST /api/vetcare/auth/login and use result.accessToken in Authorize for protected operations; the refresh token travels only in the HttpOnly vc_rt cookie. JSON responses follow the global success or error contract; HEAD, 204, 304 and file responses do not use this envelope.")
    .setVersion("0.0.1")
    .addBearerAuth({ type: "http", scheme: "bearer", bearerFormat: "JWT" }, "bearer")
    .addCookieAuth("vc_rt", { type: "apiKey", in: "cookie", name: "vc_rt", description: "HttpOnly refresh token cookie (Path=/api/vetcare/auth), set by sign-in, refresh and password change." }, "refreshCookie");
  for (const tag of SWAGGER_TAGS) builder.addTag(tag.name, tag.description);

  return prepareSwaggerDocument(swagger.SwaggerModule.createDocument(app, builder.build()));
}
