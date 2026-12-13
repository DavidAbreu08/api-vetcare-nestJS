import { RefreshSessions1795867200000 } from "./migrations/1795867200000-RefreshSessions";

/** Runs up() against a QueryRunner double and returns the SQL batches in order (never touches a database). */
async function run(options: { hasRefreshTable?: boolean } = {}) {
  const batches: string[] = [];
  const runner: any = {
    isTransactionActive: true,
    hasTable: jest.fn(async (name: string) => (name === "dbo.vc_refresh_tokens" ? options.hasRefreshTable ?? false : true)),
    query: jest.fn(async (sql: string) => { batches.push(sql.replace(/\s+/g, " ").trim()); }),
  };
  await new RefreshSessions1795867200000().up(runner);
  return batches;
}

describe("Migration 1795867200000 RefreshSessions (generated SQL)", () => {
  let batches: string[];
  const at = (pattern: string) => batches.findIndex(sql => sql.includes(pattern));

  beforeAll(async () => { batches = await run(); });

  it("requires a transaction and refuses to run twice", async () => {
    await expect(new RefreshSessions1795867200000().up({ isTransactionActive: false } as any)).rejects.toThrow(/transaction/);
    await expect(run({ hasRefreshTable: true })).rejects.toThrow(/already exists/);
  });

  it("checks preconditions before creating the table and verifies at the end", () => {
    expect(at("THROW 51110")).toBeLessThan(at("CREATE TABLE [dbo].[vc_refresh_tokens]"));
    expect(at("THROW 51119")).toBe(batches.length - 1);
  });

  it("stores only the token hash with the session, expiry, rotation, revocation and audit columns", () => {
    const ddl = batches[at("CREATE TABLE [dbo].[vc_refresh_tokens]")];
    for (const column of ["[user_id] uniqueidentifier NOT NULL", "[family_id] uniqueidentifier NOT NULL", "[token_hash] binary(32) NOT NULL",
      "[expires_at] datetime2 NOT NULL", "[last_used_at] datetime2 NULL", "[revoked_at] datetime2 NULL", "[revoked_reason] varchar(20) NULL",
      "[replaced_by] uniqueidentifier NULL", "[user_agent] nvarchar(512) NULL", "[ip_address] varchar(45) NULL", "DEFAULT SYSUTCDATETIME()"]) {
      expect(ddl).toContain(column);
    }
    expect(ddl).not.toMatch(/\[token\]|plain/i);
    expect(ddl).toContain("CREATE UNIQUE INDEX [uq_vc_refresh_tokens_token_hash]");
    expect(ddl).toContain("COLLATE Latin1_General_100_BIN2 IN ('ROTATED', 'LOGOUT', 'LOGOUT_ALL', 'REUSE_DETECTED', 'PASSWORD_CHANGED', 'PASSWORD_RESET', 'ACCOUNT_DISABLED', 'ACCOUNT_DELETED')");
  });

  it("adds a trusted foreign key without cascade", () => {
    const ddl = batches[at("fk_vc_refresh_tokens_user] FOREIGN KEY")];
    expect(ddl).toContain("WITH CHECK ADD CONSTRAINT [fk_vc_refresh_tokens_user] FOREIGN KEY ([user_id]) REFERENCES [dbo].[vc_users] ([id]);");
    expect(ddl).not.toMatch(/CASCADE|SET NULL/i);
  });

  it("only uses THROW codes 51110-51119", () => {
    const codes = batches.join(" ").match(/THROW (\d+)/g)!.map(match => Number(match.slice(6)));
    expect(codes.every(code => code >= 51110 && code <= 51119)).toBe(true);
  });
});
