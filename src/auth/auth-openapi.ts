import { applyDecorators, HttpStatus } from "@nestjs/common";
import { ApiResponse } from "@nestjs/swagger";
import { REFRESH_COOKIE_NAME, REFRESH_COOKIE_PATH } from "./refresh-cookie";

/** OpenAPI security scheme name of the refresh cookie (registered in src/swagger.ts). */
export const REFRESH_COOKIE_SECURITY = "refreshCookie";

export const SET_REFRESH_COOKIE_HEADER = {
  "Set-Cookie": {
    description: `${REFRESH_COOKIE_NAME}=<opaque refresh token>; HttpOnly; Secure; SameSite=Strict; Path=${REFRESH_COOKIE_PATH}; Max-Age=<seconds until the session expires>`,
    schema: { type: "string" },
  },
};

export const CLEAR_REFRESH_COOKIE_HEADER = {
  "Set-Cookie": {
    description: `Clears the refresh cookie: ${REFRESH_COOKIE_NAME}=; Path=${REFRESH_COOKIE_PATH}; Expires=Thu, 01 Jan 1970 00:00:00 GMT (same attributes).`,
    schema: { type: "string" },
  },
};

const RETRY_AFTER_HEADER = {
  "Retry-After": { description: "Seconds to wait before retrying.", schema: { type: "integer", minimum: 1 } },
};

/** 429 TOO_MANY_REQUESTS with the Retry-After header. */
export function ApiTooManyRequestsWithRetryAfter(description: string) {
  return ApiResponse({ status: HttpStatus.TOO_MANY_REQUESTS, description, headers: RETRY_AFTER_HEADER });
}

/** 403 of the cookie routes: CSRF header missing or Origin not allowed. */
export function ApiCsrfForbidden() {
  return applyDecorators(ApiResponse({
    status: HttpStatus.FORBIDDEN,
    description: "X-Requested-With: XMLHttpRequest header missing, or Origin not in CORS_ORIGINS.",
  }));
}
