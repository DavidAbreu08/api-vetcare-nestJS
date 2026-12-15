import { BadRequestException, HttpException, HttpStatus } from "@nestjs/common";
import type { Request } from "express";
import { metadataForHttpStatus } from "../enums/error-metadata.enum";
import { hasRequestBody, isJsonContentType, isJsonOnlyRoute, UNSUPPORTED_MEDIA_TYPE_MESSAGE } from "../guards/json-body/json-body.guard";

export const BodyParserMessages = {
  MALFORMED: "The request body is malformed or incomplete.",
  TOO_LARGE: "The request body is too large.",
  UNSUPPORTED_ENCODING: "The charset or content encoding of the request body is not supported.",
} as const;

/** Client errors of body-parser and raw-body: their `type` and the only status each one is raised with. */
const STATUS_BY_TYPE = new Map<unknown, HttpStatus>([
  ["charset.unsupported", HttpStatus.UNSUPPORTED_MEDIA_TYPE],
  ["encoding.unsupported", HttpStatus.UNSUPPORTED_MEDIA_TYPE],
  ["entity.too.large", HttpStatus.PAYLOAD_TOO_LARGE],
  ["parameters.too.many", HttpStatus.PAYLOAD_TOO_LARGE],
  ["entity.parse.failed", HttpStatus.BAD_REQUEST],
  ["querystring.parse.rangeError", HttpStatus.BAD_REQUEST],
  ["request.aborted", HttpStatus.BAD_REQUEST],
  ["request.size.invalid", HttpStatus.BAD_REQUEST],
]);

/** zlib codes of a body that is not valid gzip, deflate or brotli; body-parser adds status 400 but no `type`. */
const DECOMPRESSION_CODE = /^(Z_(DATA_ERROR|BUF_ERROR|NEED_DICT)|ERR_(BROTLI_DECODER_ERROR_|_ERROR_)\w+)$/;

function bodyParserStatus(exception: unknown, req: Request): HttpStatus | undefined {
  // Nest turns the SyntaxError of invalid JSON into a BadRequestException with the parser message, which quotes the
  // body. A parsed JSON body is never undefined, so here the parser is the one that failed.
  if (exception instanceof BadRequestException) {
    return req.body === undefined && hasRequestBody(req) && isJsonContentType(req.headers["content-type"]) ? HttpStatus.BAD_REQUEST : undefined;
  }
  if (!(exception instanceof Error) || exception instanceof HttpException) return undefined;
  const { type, status, code } = exception as Error & { type?: unknown; status?: unknown; code?: unknown };
  const expected = STATUS_BY_TYPE.get(type)
    ?? (type === undefined && typeof code === "string" && DECOMPRESSION_CODE.test(code) ? HttpStatus.BAD_REQUEST : undefined);
  return expected === status ? expected : undefined;
}

/**
 * Safe 4xx for an error raised by the Express body parsers, or undefined for any other error. The parsers run before
 * routing, so an error of a request that already matched a route is never one of theirs, whatever its fields say. A
 * non-JSON body on a JSON-only route gets the 415 that JsonBodyGuard would have answered.
 */
export function translateBodyParserError(exception: unknown, req: Request): HttpException | undefined {
  if (req.route !== undefined) return undefined;
  const status = bodyParserStatus(exception, req);
  if (status === undefined) return undefined;
  const reply = (code: HttpStatus, message: string) =>
    new HttpException({ message, errorMetadata: metadataForHttpStatus(code) }, code, { cause: exception });
  if (!isJsonContentType(req.headers["content-type"]) && isJsonOnlyRoute(req)) return reply(HttpStatus.UNSUPPORTED_MEDIA_TYPE, UNSUPPORTED_MEDIA_TYPE_MESSAGE);
  if (status === HttpStatus.UNSUPPORTED_MEDIA_TYPE) return reply(status, BodyParserMessages.UNSUPPORTED_ENCODING);
  return reply(status, status === HttpStatus.PAYLOAD_TOO_LARGE ? BodyParserMessages.TOO_LARGE : BodyParserMessages.MALFORMED);
}
