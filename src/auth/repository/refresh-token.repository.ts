import { Injectable } from "@nestjs/common";
import { EntityManager, MssqlParameter } from "typeorm";
import { utcInstantParam, uuidParam } from "src/app/core/persistence/sql-params";
import { RefreshTokenRevocation } from "../entities/refresh-token.entity";

const hashParam = (tokenHash: Buffer) => new MssqlParameter(tokenHash, "varbinary", 32);
const reasonParam = (reason: RefreshTokenRevocation) => new MssqlParameter(reason, "varchar", 20);
const userAgentParam = (value: string | null) => new MssqlParameter(value === null ? null : value.slice(0, 512), "nvarchar", 512);
const ipParam = (value: string | null) => new MssqlParameter(value === null ? null : value.slice(0, 45), "varchar", 45);

const COLUMNS = "[id], [user_id], [family_id], [expires_at], [revoked_at], [revoked_reason], [replaced_by]";

export type RefreshTokenRow = {
  id: string; userId: string; familyId: string; expiresAt: Date;
  revokedAt: Date | null; revokedReason: RefreshTokenRevocation | null; replacedBy: string | null;
};

export type NewRefreshToken = {
  id: string; userId: string; familyId: string; tokenHash: Buffer; createdAt: Date; expiresAt: Date;
  userAgent: string | null; ipAddress: string | null;
};

function toRow(raw: Record<string, any>): RefreshTokenRow {
  return {
    id: String(raw.id).toLowerCase(), userId: String(raw.user_id).toLowerCase(), familyId: String(raw.family_id).toLowerCase(),
    expiresAt: new Date(raw.expires_at), revokedAt: raw.revoked_at ? new Date(raw.revoked_at) : null,
    revokedReason: raw.revoked_reason ?? null, replacedBy: raw.replaced_by ? String(raw.replaced_by).toLowerCase() : null,
  };
}

/**
 * Persistence of vc_refresh_tokens; every method receives only the SHA-256 hash, never the plain token.
 * Lock order (same as the password flows): the caller locks the vc_users row first, then these rows.
 */
@Injectable()
export class RefreshTokenRepository {
  /** Plain read (no lock hints), used to learn the account before locking it. */
  async findByHash(manager: EntityManager, tokenHash: Buffer): Promise<RefreshTokenRow | null> {
    const rows: Record<string, any>[] = await manager.query(
      `SELECT ${COLUMNS} FROM [dbo].[vc_refresh_tokens] WHERE [token_hash] = @0`, [hashParam(tokenHash)]);
    return rows?.length === 1 ? toRow(rows[0]) : null;
  }

  /** Same row with UPDLOCK until the caller's transaction ends (after the account row lock). */
  async lockByHash(manager: EntityManager, tokenHash: Buffer): Promise<RefreshTokenRow | null> {
    const rows: Record<string, any>[] = await manager.query(
      `SELECT ${COLUMNS} FROM [dbo].[vc_refresh_tokens] WITH (UPDLOCK, ROWLOCK) WHERE [token_hash] = @0`, [hashParam(tokenHash)]);
    return rows?.length === 1 ? toRow(rows[0]) : null;
  }

  async insert(manager: EntityManager, token: NewRefreshToken): Promise<void> {
    await manager.query(
      "INSERT INTO [dbo].[vc_refresh_tokens] ([id], [user_id], [family_id], [token_hash], [created_at], [expires_at], [user_agent], [ip_address]) " +
      "VALUES (@0, @1, @2, @3, @4, @5, @6, @7)",
      [uuidParam(token.id), uuidParam(token.userId), uuidParam(token.familyId), hashParam(token.tokenHash), utcInstantParam(token.createdAt),
        utcInstantParam(token.expiresAt), userAgentParam(token.userAgent), ipParam(token.ipAddress)],
    );
  }

  /** Marks a still-active token as rotated into successorId; false when it was no longer active. */
  async markRotated(manager: EntityManager, id: string, successorId: string, now: Date): Promise<boolean> {
    const rows: unknown[] = await manager.query(
      "UPDATE [dbo].[vc_refresh_tokens] SET [revoked_at] = @0, [last_used_at] = @0, [revoked_reason] = @1, [replaced_by] = @2 " +
      "OUTPUT inserted.[id] WHERE [id] = @3 AND [revoked_at] IS NULL",
      [utcInstantParam(now), reasonParam(RefreshTokenRevocation.ROTATED), uuidParam(successorId), uuidParam(id)],
    );
    return rows?.length === 1;
  }

  /** Revokes every still-active token of the session. */
  async revokeFamily(manager: EntityManager, familyId: string, now: Date, reason: RefreshTokenRevocation): Promise<void> {
    await manager.query(
      "UPDATE [dbo].[vc_refresh_tokens] SET [revoked_at] = @0, [revoked_reason] = @1 WHERE [family_id] = @2 AND [revoked_at] IS NULL",
      [utcInstantParam(now), reasonParam(reason), uuidParam(familyId)],
    );
  }

  /** Revokes every still-active token (every session) of the account. */
  revokeAllForUser(manager: EntityManager, userId: string, now: Date, reason: RefreshTokenRevocation): Promise<void> {
    return revokeUserSessions(manager, userId, now, reason);
  }

  /** True while the token identified by its hash is active (not revoked, not expired). */
  async isTokenActive(manager: EntityManager, tokenHash: Buffer, now: Date): Promise<boolean> {
    const rows: unknown[] = await manager.query(
      "SELECT 1 AS [active] FROM [dbo].[vc_refresh_tokens] WHERE [token_hash] = @0 AND [revoked_at] IS NULL AND [expires_at] > @1",
      [hashParam(tokenHash), utcInstantParam(now)],
    );
    return rows?.length === 1;
  }

  /** A session is active while it has a non-revoked, unexpired token of that account (checked on every access token). */
  async isSessionActive(manager: EntityManager, familyId: string, userId: string, now: Date): Promise<boolean> {
    const rows: unknown[] = await manager.query(
      "SELECT TOP (1) 1 AS [active] FROM [dbo].[vc_refresh_tokens] " +
      "WHERE [family_id] = @0 AND [user_id] = @1 AND [revoked_at] IS NULL AND [expires_at] > @2",
      [uuidParam(familyId), uuidParam(userId), utcInstantParam(now)],
    );
    return rows?.length === 1;
  }

  /** Cleanup: rows whose session has expired (revoked rows are kept until then for reuse detection). */
  async deleteExpired(manager: EntityManager, now: Date): Promise<number> {
    const rows: unknown[] = await manager.query(
      "DELETE FROM [dbo].[vc_refresh_tokens] OUTPUT deleted.[id] WHERE [expires_at] <= @0", [utcInstantParam(now)]);
    return rows?.length ?? 0;
  }
}

/**
 * Revokes every active session of an account inside the caller's transaction (the account row must already be
 * locked or updated by it). Exported for the account flows (deactivation, deletion) in UsersBusinessService.
 */
export async function revokeUserSessions(manager: EntityManager, userId: string, now: Date, reason: RefreshTokenRevocation): Promise<void> {
  await manager.query(
    "UPDATE [dbo].[vc_refresh_tokens] SET [revoked_at] = @0, [revoked_reason] = @1 WHERE [user_id] = @2 AND [revoked_at] IS NULL",
    [utcInstantParam(now), reasonParam(reason), uuidParam(userId)],
  );
}
