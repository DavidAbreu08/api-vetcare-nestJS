import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import type { Request } from "express";
import { applicationError } from "src/app/core/exceptions/application-error";
import { ErrorMetadata } from "src/app/core/enums/error-metadata.enum";
import { isAllowedOrigin } from "src/cors";
import { AuthMessages } from "../auth.messages";

export const CSRF_HEADER = "X-Requested-With";
export const CSRF_HEADER_VALUE = "XMLHttpRequest";

/**
 * Second line of defence (after SameSite=Strict) for the routes authenticated by the refresh cookie: requires
 * X-Requested-With: XMLHttpRequest (a cross-site form cannot send it, and CORS preflight blocks other origins) and,
 * when the browser sends Origin, an origin from CORS_ORIGINS. Failure: 403 FORBIDDEN.
 */
@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    if (req.header(CSRF_HEADER) !== CSRF_HEADER_VALUE) throw applicationError(ErrorMetadata.FORBIDDEN, AuthMessages.CSRF_HEADER_REQUIRED);
    const origin = req.header("Origin");
    if (origin !== undefined && !isAllowedOrigin(origin)) throw applicationError(ErrorMetadata.FORBIDDEN, AuthMessages.ORIGIN_NOT_ALLOWED);
    return true;
  }
}
