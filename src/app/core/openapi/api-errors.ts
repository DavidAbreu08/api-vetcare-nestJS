import { applyDecorators } from "@nestjs/common";
import { ApiResponse } from "@nestjs/swagger";
import { ErrorHttpStatus, ErrorMetadata } from "../enums/error-metadata.enum";

/**
 * Documents the errors an operation raises, by category: the HTTP status comes from ErrorHttpStatus and every example
 * carries the errorMetadata the API really returns (prepareSwaggerDocument only guesses it from the status). Categories
 * that share a status become named examples of that response, so declare all of them in one call. The schema of the
 * error envelope is added by prepareSwaggerDocument.
 */
export function ApiErrors(errors: Partial<Record<ErrorMetadata, string>>) {
  const byStatus = new Map<number, [ErrorMetadata, string][]>();
  for (const [metadata, description] of Object.entries(errors) as [ErrorMetadata, string][]) {
    const status = ErrorHttpStatus[metadata];
    byStatus.set(status, [...(byStatus.get(status) ?? []), [metadata, description]]);
  }
  return applyDecorators(...[...byStatus].map(([status, cases]) => {
    const body = ([metadata, description]: [ErrorMetadata, string]) =>
      ({ status, friendlyMessage: description, success: false, result: null, errorMetadata: metadata });
    return ApiResponse({
      status,
      description: cases.map(([metadata, description]) => `${metadata}: ${description}`).join(" "),
      content: {
        "application/json": cases.length === 1
          ? { example: body(cases[0]) }
          : { examples: Object.fromEntries(cases.map(item => [item[0], { summary: item[1], value: body(item) }])) },
      },
    });
  }));
}

/** Descriptions shared by many operations. */
export const ApiErrorText = {
  INVALID_INPUT: "Invalid or unknown fields in the body or query.",
  INVALID_ID: "The id in the path is not a UUID.",
  RETRY: "The operation conflicted with a concurrent change; retry.",
} as const;
