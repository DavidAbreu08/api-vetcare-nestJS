import * as express from "express";
import * as request from "supertest";
import { parseTrustProxy } from "./trust-proxy";

describe("parseTrustProxy (TRUST_PROXY, R-31)", () => {
  it("defaults to 0 (no proxy) when unset or blank", () => {
    for (const raw of [undefined, "", "  "]) expect(parseTrustProxy(raw)).toBe(0);
  });

  it("accepts a non-negative integer number of proxies", () => {
    expect(parseTrustProxy("0")).toBe(0);
    expect(parseTrustProxy(" 1 ")).toBe(1);
    expect(parseTrustProxy("3")).toBe(3);
  });

  it("refuses true and every non-numeric value with a clear message", () => {
    for (const raw of ["true", "TRUE", "false", "-1", "1.5", "1e2", "loopback", "10.0.0.0/8", "1,2", "99999999999999999999"]) {
      expect(() => parseTrustProxy(raw)).toThrow(/TRUST_PROXY must be a non-negative integer/);
    }
  });

  it("with N proxies, req.ip is the address added by the N-th proxy, not one chosen by the client", async () => {
    const ipWith = async (raw: string | undefined) => {
      const app = express();
      app.set("trust proxy", parseTrustProxy(raw));
      app.get("/", (req, res) => { res.send(req.ip); });
      return (await request(app).get("/").set("X-Forwarded-For", "6.6.6.6, 203.0.113.7")).text;
    };
    expect(await ipWith(undefined)).not.toBe("203.0.113.7");
    expect(await ipWith(undefined)).not.toBe("6.6.6.6");
    expect(await ipWith("1")).toBe("203.0.113.7");
    expect(await ipWith("2")).toBe("6.6.6.6");
  });
});
