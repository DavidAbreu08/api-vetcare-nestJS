import { Logger } from "@nestjs/common";
import { MssqlParameter } from "typeorm";
import { AuthMessages } from "./auth.messages";
import { RefreshTokenRepository } from "./repository/refresh-token.repository";
import { SessionCleanupService } from "./session-cleanup.service";

/** R-30: hourly deletion of refresh tokens whose session has expired. */
describe("SessionCleanupService.deleteExpiredSessions", () => {
  const setup = (query: jest.Mock) => {
    const dataSource = { manager: { query } };
    return new SessionCleanupService(new RefreshTokenRepository(), dataSource as any);
  };
  let log: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    log = jest.spyOn(Logger.prototype, "log").mockImplementation(() => undefined);
    error = jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it("deletes only rows whose session expired at or before now (revoked rows that are still valid stay) and logs the count", async () => {
    const query = jest.fn(async () => [{ id: "a" }, { id: "b" }]);
    const before = Date.now();
    await setup(query).deleteExpiredSessions();
    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0] as unknown as [string, MssqlParameter[]];
    expect(sql).toBe("DELETE FROM [dbo].[vc_refresh_tokens] OUTPUT deleted.[id] WHERE [expires_at] <= @0");
    expect(sql).not.toMatch(/revoked_at/);
    expect(params).toHaveLength(1);
    expect(params[0]).toBeInstanceOf(MssqlParameter);
    const now = (params[0].value as Date).getTime();
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
    expect(log).toHaveBeenCalledWith(`${AuthMessages.SESSION_CLEANUP_DONE}: 2`);
  });

  it("reports 0 when nothing expired", async () => {
    await setup(jest.fn(async () => [])).deleteExpiredSessions();
    expect(log).toHaveBeenCalledWith(`${AuthMessages.SESSION_CLEANUP_DONE}: 0`);
  });

  it("never throws from the scheduled job and logs no database details on failure", async () => {
    const failure = new Error("Login failed for user 'vetcare'; password=secret");
    await expect(setup(jest.fn(async () => { throw failure; })).deleteExpiredSessions()).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(AuthMessages.SESSION_CLEANUP_FAILED);
    expect(JSON.stringify(error.mock.calls)).not.toMatch(/secret|vetcare'/);
  });

  it("is scheduled every hour", () => {
    const { CronExpression } = jest.requireActual("@nestjs/schedule");
    const metadata = Reflect.getMetadataKeys(SessionCleanupService.prototype.deleteExpiredSessions)
      .map(key => Reflect.getMetadata(key, SessionCleanupService.prototype.deleteExpiredSessions));
    expect(JSON.stringify(metadata)).toContain(CronExpression.EVERY_HOUR);
  });
});
