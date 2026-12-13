import { applyDecorators, CanActivate, ExecutionContext, HttpStatus, Injectable, UnsupportedMediaTypeException, UseGuards } from "@nestjs/common";
import { ApiResponse } from "@nestjs/swagger";
import type { Request } from "express";
import { ErrorMetadata } from "../../enums/error-metadata.enum";

export const UNSUPPORTED_MEDIA_TYPE_MESSAGE = "Unsupported media type: send the request body as application/json.";

/**
 * True when the request carries a body: chunked transfer, or a Content-Length above 0. A POST without body (the
 * frontend's refresh, logout and logout-all) has no Content-Length or "Content-Length: 0", and no Content-Type.
 */
export function hasRequestBody(req: Request): boolean {
  if (req.headers["transfer-encoding"] !== undefined) return true;
  const length = Number(req.headers["content-length"] ?? 0);
  return Number.isNaN(length) || length > 0;
}

/** application/json with or without parameters (charset). Any other type, or none, is not JSON. */
export function isJsonContentType(header: string | undefined): boolean {
  return (header ?? "").split(";")[0].trim().toLowerCase() === "application/json";
}

/**
 * 415 HTTP_ERROR for a request with a body that is not application/json, before the route's other guards, pipes and
 * handler run. Requests without a body pass whatever their Content-Type.
 */
@Injectable()
export class JsonBodyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    if (hasRequestBody(req) && !isJsonContentType(req.headers["content-type"])) {
      throw new UnsupportedMediaTypeException({ message: UNSUPPORTED_MEDIA_TYPE_MESSAGE, errorMetadata: ErrorMetadata.HTTP_ERROR });
    }
    return true;
  }
}

/**
 * Applies JsonBodyGuard and documents the 415. On a controller class it runs before the guards of each method. On a
 * method, put it below the method's other @UseGuards: method decorators apply bottom-up, so it then runs first.
 */
export function JsonBodyOnly() {
  return applyDecorators(
    UseGuards(JsonBodyGuard),
    ApiResponse({ status: HttpStatus.UNSUPPORTED_MEDIA_TYPE, description: "HTTP_ERROR: the request has a body that is not application/json (charset allowed). Requests without a body are accepted." }),
  );
}
