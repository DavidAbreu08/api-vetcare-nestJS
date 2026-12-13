import { hasRequestBody, isJsonContentType } from "./json-body.guard";

const req = (headers: Record<string, string>) => ({ headers }) as any;

describe("JsonBodyGuard helpers (R-34)", () => {
  it("detects a body from a positive Content-Length or a chunked transfer", () => {
    expect(hasRequestBody(req({}))).toBe(false);
    expect(hasRequestBody(req({ "content-length": "0" }))).toBe(false);
    expect(hasRequestBody(req({ "content-length": "12" }))).toBe(true);
    expect(hasRequestBody(req({ "transfer-encoding": "chunked" }))).toBe(true);
    expect(hasRequestBody(req({ "content-length": "x" }))).toBe(true);
  });

  it("accepts application/json with or without parameters, and nothing else", () => {
    for (const type of ["application/json", "Application/JSON", "application/json; charset=utf-8", " application/json ;charset=UTF-8"]) expect(isJsonContentType(type)).toBe(true);
    for (const type of [undefined, "", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "text/plain", "application/jsonp", "application/problem+json", "text/json"]) expect(isJsonContentType(type)).toBe(false);
  });
});
