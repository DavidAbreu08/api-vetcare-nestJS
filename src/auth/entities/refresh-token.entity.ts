import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from "typeorm";
import { UsersEntity } from "../../app/users/entities/users.entity";
import { utcDateTimeTransformer } from "../../app/core/persistence/utc-datetime";

/** Why a refresh token stopped being usable (vc_refresh_tokens.revoked_reason). */
export enum RefreshTokenRevocation {
  /** Exchanged by POST /auth/refresh; replaced_by points to the successor. */
  ROTATED = "ROTATED",
  LOGOUT = "LOGOUT",
  LOGOUT_ALL = "LOGOUT_ALL",
  /** An already rotated or revoked token was presented: the whole family is revoked. */
  REUSE_DETECTED = "REUSE_DETECTED",
  PASSWORD_CHANGED = "PASSWORD_CHANGED",
  PASSWORD_RESET = "PASSWORD_RESET",
  ACCOUNT_DISABLED = "ACCOUNT_DISABLED",
  ACCOUNT_DELETED = "ACCOUNT_DELETED",
}

/**
 * Refresh token of a session. A session (family_id, the "sid" claim of access tokens) is the chain of tokens
 * created by one sign-in; each rotation inserts a successor with the same family_id and expires_at (absolute
 * lifetime from sign-in). Only the SHA-256 of the token is stored. Rows are deleted by the hourly cleanup once
 * expires_at has passed, so revoked tokens are kept (reuse detection) until their family would have expired anyway.
 */
@Entity({ name: "vc_refresh_tokens" })
@Index("uq_vc_refresh_tokens_token_hash", ["tokenHash"], { unique: true })
@Index("ix_vc_refresh_tokens_user_id", ["userId"])
@Index("ix_vc_refresh_tokens_family_id", ["familyId"])
@Index("ix_vc_refresh_tokens_expires_at", ["expiresAt"])
@Check("ck_vc_refresh_tokens_dates", "[expires_at] > [created_at]")
@Check("ck_vc_refresh_tokens_revoked", "([revoked_at] IS NULL AND [revoked_reason] IS NULL) OR ([revoked_at] IS NOT NULL AND [revoked_reason] IS NOT NULL)")
@Check("ck_vc_refresh_tokens_revoked_reason", "[revoked_reason] COLLATE Latin1_General_100_BIN2 IN ('ROTATED', 'LOGOUT', 'LOGOUT_ALL', 'REUSE_DETECTED', 'PASSWORD_CHANGED', 'PASSWORD_RESET', 'ACCOUNT_DISABLED', 'ACCOUNT_DELETED')")
@Check("ck_vc_refresh_tokens_replaced","[replaced_by] IS NULL OR [revoked_reason] = 'ROTATED'")
export class RefreshTokenEntity {
  @PrimaryGeneratedColumn("uuid", { primaryKeyConstraintName: "pk_vc_refresh_tokens" })
  id: string;

  @Column({ name: "user_id", type: "uniqueidentifier" })
  userId: string;

  @ManyToOne(() => UsersEntity, { nullable: false })
  @JoinColumn({ name: "user_id", foreignKeyConstraintName: "fk_vc_refresh_tokens_user" })
  user: UsersEntity;

  /** Session id: shared by every token of one sign-in chain; carried as "sid" in access tokens. */
  @Column({ name: "family_id", type: "uniqueidentifier" })
  familyId: string;

  /** SHA-256 (32 bytes) of the token text in utf8. */
  @Column({ name: "token_hash", type: "binary", length: 32 })
  tokenHash: Buffer;

  @Column({ name: "created_at", type: "datetime2", default: () => "SYSUTCDATETIME()", transformer: utcDateTimeTransformer })
  createdAt: Date;

  /** Absolute end of the session (inherited by successors). */
  @Column({ name: "expires_at", type: "datetime2", transformer: utcDateTimeTransformer })
  expiresAt: Date;

  /** When this token was last presented (rotation). */
  @Column({ name: "last_used_at", type: "datetime2", nullable: true, transformer: utcDateTimeTransformer })
  lastUsedAt: Date | null;

  @Column({ name: "revoked_at", type: "datetime2", nullable: true, transformer: utcDateTimeTransformer })
  revokedAt: Date | null;

  @Column({ name: "revoked_reason", type: "varchar", length: 20, nullable: true })
  revokedReason: RefreshTokenRevocation | null;

  /** Successor id after a rotation (no foreign key: rows are cleaned up independently). */
  @Column({ name: "replaced_by", type: "uniqueidentifier", nullable: true })
  replacedBy: string | null;

  /** Audit only. */
  @Column({ name: "user_agent", type: "nvarchar", length: 512, nullable: true })
  userAgent: string | null;

  /** Audit only (req.ip; depends on TRUST_PROXY). */
  @Column({ name: "ip_address", type: "varchar", length: 45, nullable: true })
  ipAddress: string | null;
}
