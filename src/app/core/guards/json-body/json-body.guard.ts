import { applyDecorators, CanActivate, ExecutionContext, HttpStatus, Injectable, RequestMethod, UnsupportedMediaTypeException, UseGuards } from "@nestjs/common";
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import { ApiResponse } from "@nestjs/swagger";
import type { Request } from "express";
import { API_PREFIX } from "src/api-routing";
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

/** Controllers (every route) and handlers declared with @JsonBodyOnly. */
const jsonOnlyRoutes: { controller: object; handler?: object }[] = [];

const segments = (path: string) => path.toLowerCase().split("/").filter(Boolean);

function routePaths(target: object): string[] {
  const path = Reflect.getMetadata(PATH_METADATA, target) as string | string[] | undefined;
  return Array.isArray(path) ? path : [path ?? ""];
}

/**
 * True when the request addresses a route declared with @JsonBodyOnly. Only for errors raised before routing (the body
 * parser runs first, so JsonBodyGuard never sees the request); the paths come from the routing metadata.
 */
export function isJsonOnlyRoute(req: Request): boolean {
  const requested = segments(req.originalUrl.split("?")[0]);
  return jsonOnlyRoutes.some(({ controller, handler }) => {
    if (handler && RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod] !== req.method) return false;
    return routePaths(controller).some(base => (handler ? routePaths(handler) : [""]).some(path => {
      const declared = segments(`${API_PREFIX}/${base}/${path}`);
      if (handler ? declared.length !== requested.length : declared.length > requested.length) return false;
      return declared.every((segment, index) => segment.startsWith(":") || segment === requested[index]);
    }));
  });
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
    (target: object, _key?: string | symbol, descriptor?: PropertyDescriptor) => {
      jsonOnlyRoutes.push(descriptor ? { controller: target.constructor, handler: descriptor.value as object } : { controller: target });
    },
    ApiResponse({ status: HttpStatus.UNSUPPORTED_MEDIA_TYPE, description: "HTTP_ERROR: the request has a body that is not application/json, or JSON in an unsupported charset or Content-Encoding. Requests without a body are accepted." }),
  );
}
