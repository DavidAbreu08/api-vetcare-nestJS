import { MigrationInterface, QueryRunner } from "typeorm";

const TABLE = "N'dbo.vc_refresh_tokens'";

export const REFRESH_TOKEN_REASONS = [
  "ROTATED", "LOGOUT", "LOGOUT_ALL", "REUSE_DETECTED", "PASSWORD_CHANGED", "PASSWORD_RESET", "ACCOUNT_DISABLED", "ACCOUNT_DELETED",
];

/**
 * Server-side sessions for auth v2: vc_refresh_tokens stores the SHA-256 of each opaque refresh token with its
 * session (family_id), absolute expiry, rotation link (replaced_by), revocation (revoked_at, revoked_reason) and
 * audit fields (created_at, last_used_at, user_agent, ip_address). New table only: no existing data changes.
 * THROW codes 51110-51119.
 */
export class RefreshSessions1795867200000 implements MigrationInterface {
  name = "RefreshSessions1795867200000";

  async up(queryRunner: QueryRunner): Promise<void> {
    if (!queryRunner.isTransactionActive) throw new Error("Run this migration in a transaction (TypeORM --transaction all).");
    if (!(await queryRunner.hasTable("dbo.vc_users"))) throw new Error("Missing dbo.vc_users; apply the previous migrations first.");
    if (await queryRunner.hasTable("dbo.vc_refresh_tokens")) throw new Error("dbo.vc_refresh_tokens already exists; review migration state.");

    // 1. Preconditions.
    await queryRunner.query(`
      IF OBJECT_ID(${TABLE}, N'U') IS NOT NULL
        OR OBJECT_ID(N'dbo.pk_vc_refresh_tokens') IS NOT NULL
        OR OBJECT_ID(N'dbo.fk_vc_refresh_tokens_user') IS NOT NULL
        THROW 51110, 'vc_refresh_tokens objects already exist; review migration state.', 1;
      IF OBJECT_ID(N'dbo.vc_users', N'U') IS NULL
        OR COL_LENGTH(N'dbo.vc_users', N'id') IS NULL
        THROW 51111, 'vc_users is missing; review migration state.', 1;
    `);

    // 2. Table, constraints and trusted foreign key without cascade (tokens are revoked, never cascaded).
    await queryRunner.query(`
      CREATE TABLE [dbo].[vc_refresh_tokens] (
        [id] uniqueidentifier NOT NULL CONSTRAINT [df_vc_refresh_tokens_id] DEFAULT NEWSEQUENTIALID(),
        [user_id] uniqueidentifier NOT NULL,
        [family_id] uniqueidentifier NOT NULL,
        [token_hash] binary(32) NOT NULL,
        [created_at] datetime2 NOT NULL CONSTRAINT [df_vc_refresh_tokens_created_at] DEFAULT SYSUTCDATETIME(),
        [expires_at] datetime2 NOT NULL,
        [last_used_at] datetime2 NULL,
        [revoked_at] datetime2 NULL,
        [revoked_reason] varchar(20) NULL,
        [replaced_by] uniqueidentifier NULL,
        [user_agent] nvarchar(512) NULL,
        [ip_address] varchar(45) NULL,
        CONSTRAINT [pk_vc_refresh_tokens] PRIMARY KEY ([id]),
        CONSTRAINT [ck_vc_refresh_tokens_dates] CHECK ([expires_at] > [created_at]),
        CONSTRAINT [ck_vc_refresh_tokens_revoked] CHECK (([revoked_at] IS NULL AND [revoked_reason] IS NULL) OR ([revoked_at] IS NOT NULL AND [revoked_reason] IS NOT NULL)),
        CONSTRAINT [ck_vc_refresh_tokens_revoked_reason] CHECK ([revoked_reason] COLLATE Latin1_General_100_BIN2 IN (${REFRESH_TOKEN_REASONS.map(reason => `'${reason}'`).join(", ")})),
        CONSTRAINT [ck_vc_refresh_tokens_replaced] CHECK ([replaced_by] IS NULL OR [revoked_reason] = 'ROTATED')
      );
      CREATE UNIQUE INDEX [uq_vc_refresh_tokens_token_hash] ON [dbo].[vc_refresh_tokens] ([token_hash]);
      CREATE INDEX [ix_vc_refresh_tokens_user_id] ON [dbo].[vc_refresh_tokens] ([user_id]);
      CREATE INDEX [ix_vc_refresh_tokens_family_id] ON [dbo].[vc_refresh_tokens] ([family_id]);
      CREATE INDEX [ix_vc_refresh_tokens_expires_at] ON [dbo].[vc_refresh_tokens] ([expires_at]);
      ALTER TABLE [dbo].[vc_refresh_tokens] WITH CHECK ADD CONSTRAINT [fk_vc_refresh_tokens_user]
        FOREIGN KEY ([user_id]) REFERENCES [dbo].[vc_users] ([id]);
    `);

    // 3. Final verification.
    await queryRunner.query(`
      IF OBJECT_ID(N'dbo.pk_vc_refresh_tokens', N'PK') IS NULL
        OR NOT EXISTS (SELECT 1 FROM sys.indexes WHERE [object_id] = OBJECT_ID(${TABLE}) AND [name] = N'uq_vc_refresh_tokens_token_hash' AND [is_unique] = 1)
        OR NOT EXISTS (SELECT 1 FROM sys.indexes WHERE [object_id] = OBJECT_ID(${TABLE}) AND [name] = N'ix_vc_refresh_tokens_family_id')
        OR NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE [name] = N'fk_vc_refresh_tokens_user'
          AND [parent_object_id] = OBJECT_ID(${TABLE}) AND [is_not_trusted] = 0 AND [delete_referential_action] = 0)
        OR (SELECT COUNT(*) FROM sys.check_constraints WHERE [parent_object_id] = OBJECT_ID(${TABLE}) AND [is_not_trusted] = 0) <> 4
        THROW 51119, 'vc_refresh_tokens is not in the expected final state.', 1;
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Dropping the table only ends every session (users sign in again); no other data depends on it.
    await queryRunner.query("DROP TABLE [dbo].[vc_refresh_tokens];");
  }
}
