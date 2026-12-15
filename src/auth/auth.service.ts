import { applicationError } from "src/app/core/exceptions/application-error";
import { ErrorMetadata } from "src/app/core/enums/error-metadata.enum";
import { AuthMessages } from "./auth.messages";
import { Injectable, Logger } from "@nestjs/common";
import { UsersService } from "src/app/users/users.service";
import { JwtService } from "@nestjs/jwt";
import { DataSource, EntityManager } from "typeorm";
import { randomBytes, randomUUID, createHash } from "crypto";
import { CurrentUser } from "./types/current-user";
import { normalizeEmail } from "src/app/core/catalog";
import { EmailService } from "src/email/email.service";
import { ResetTokenEntityRepository } from "./repository/reset-token.repository";
import { RefreshTokenRepository } from "./repository/refresh-token.repository";
import { RefreshTokenRevocation } from "./entities/refresh-token.entity";
import { generateResetToken, hashResetToken } from "src/app/core/generated/generate-reset-token";
import { PersistenceService } from "src/app/core/persistence/persistence.service";
import { authConfig } from "./auth.config";
import { hashPassword, needsRehash, verifyPassword } from "./password-policy";
import { clearLoginLimits } from "./guards/auth-rate-limit.guard";
import { AuthRoleCode, AuthSessionDto, AuthUserDto } from "./dto/auth-session.dto";
import { REFRESH_TOKEN_FORMAT } from "./refresh-cookie";

/** Per-account issuance limit: at most this many tokens created in RESET_TOKEN_WINDOW_MS. */
export const RESET_TOKENS_PER_WINDOW = 3;
export const RESET_TOKEN_WINDOW_MS = 1000 * 60 * 60;

/** Audit data of the request that creates or rotates a session. */
export type ClientContext = { userAgent: string | null; ipAddress: string | null };

/** A session ready to answer: the public body plus the refresh token for the cookie. */
export type IssuedSession = { body: AuthSessionDto; refreshToken: string; refreshExpiresAt: Date };

/** Result of POST /auth/refresh; on failure the controller answers 401 and clears the cookie when asked to. */
export type RefreshOutcome = { ok: true; session: IssuedSession } | { ok: false; clearCookie: boolean };

type GraceEntry = { successorToken: string; successorHash: Buffer; userId: string; familyId: string; expiresAt: Date; until: number };

const sha256 = (token: string) => createHash("sha256").update(token, "utf8").digest();
const unauthorized = (message: string = AuthMessages.INVALID_SESSION) => applicationError(ErrorMetadata.UNAUTHORIZED, message);

/**
 * Sign-in, refresh-token sessions and password flows.
 *
 * Lock order: every transaction that writes vc_reset_tokens or vc_refresh_tokens (sign-in, refresh, logout, forgot,
 * reset, change password, account deactivation and deletion) locks the vc_users row first and only then reads with
 * locks or writes the token tables. With a single order no two of these flows can wait on each other in a cycle.
 */
@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  /**
   * Successors of recently rotated refresh tokens, by the hex hash of the rotated token, kept for the grace window
   * so that concurrent refreshes from the same browser get the same successor. Process memory only: with several
   * instances a concurrent refresh served by another instance gets 401 without revoking the session or clearing
   * the cookie.
   * TODO(scale): with several API instances, move this to a shared store (e.g. Redis), together with the rate-limit
   * counters of AuthRateLimitGuard.
   */
  private readonly grace = new Map<string, GraceEntry>();

  constructor(
    private readonly userService: UsersService,
    private readonly jwtService: JwtService,
    private readonly emailService: EmailService,
    private readonly resetTokenRepo: ResetTokenEntityRepository,
    private readonly refreshTokens: RefreshTokenRepository,
    private readonly dataSource: DataSource,
    private readonly persistence: PersistenceService,
  ) {}

  private transaction<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.persistence.execute(() => this.dataSource.transaction(work));
  }

  /**
   * Same 401 for an unknown email, a wrong password and an inactive account. bcrypt runs in every case (a dummy hash
   * when the email is unknown) so the response time does not reveal which one happened.
   *
   * The database compares emails with a collation that ignores character width and some code points (NUL, emoji, zero
   * width joiner), while the rate limits are keyed by the exact normalized email. An account found through such another
   * spelling is therefore treated as unknown; otherwise every spelling would have its own failure counter.
   *
   * recordFailure (see withLoginAttempt) is called for wrong credentials only.
   */
  async login(email: string, password: string, client: ClientContext, recordFailure: () => void): Promise<IssuedSession> {
    const normalized = normalizeEmail(email);
    const found = typeof normalized === "string" && normalized
      ? await this.userService.findForAuthentication({ email: normalized })
      : null;
    const user = found && normalizeEmail(found.email) === normalized ? found : null;
    const valid = await verifyPassword(password, user?.passwordHash);
    if (!user || !valid || !user.isActive) {
      // Counted for unknown emails too: the per-account 429 must not reveal which emails exist.
      recordFailure();
      throw unauthorized(AuthMessages.INVALID_CREDENTIALS);
    }

    // Hashes from before auth v2 (cost < 12) are upgraded on a successful sign-in; computed outside the transaction.
    const upgradedHash = needsRehash(user.passwordHash) ? await hashPassword(password) : null;
    const now = new Date();
    const created = await this.transaction(async manager => {
      // Re-checked under the account lock: a password change, reset or deactivation that committed meanwhile wins. A
      // hash that changed is verified again, so a concurrent sign-in that only upgraded its cost does not fail this one.
      const current = await this.userService.lockCredentials(manager, user.id);
      if (!current || !current.isActive) return null;
      if (current.passwordHash !== user.passwordHash && !(await verifyPassword(password, current.passwordHash))) return null;
      // Same password, stronger hash: password_changed_at is kept and no session is revoked.
      if (upgradedHash && current.passwordHash === user.passwordHash) {
        await this.userService.upgradePasswordHash(manager, user.id, upgradedHash, user.passwordHash);
      }
      return this.createSession(manager, user.id, randomUUID(), new Date(now.getTime() + authConfig().refreshTokenTtlDays * 86_400_000), now, client);
    });
    if (!created) throw unauthorized(AuthMessages.INVALID_CREDENTIALS);
    return this.issue(user.id, created.familyId, created.token, created.expiresAt);
  }

  /**
   * Rotation with reuse detection. A rotated token presented again within the grace window returns the same
   * successor (concurrent requests); any other rotated or revoked token revokes the whole session (family).
   */
  async refresh(token: string | undefined, client: ClientContext): Promise<RefreshOutcome> {
    if (!token || !REFRESH_TOKEN_FORMAT.test(token)) return { ok: false, clearCookie: true };
    const tokenHash = sha256(token);
    const found = await this.persistence.execute(() => this.refreshTokens.findByHash(this.dataSource.manager, tokenHash));
    if (!found) return { ok: false, clearCookie: true };

    const now = new Date();
    type Step = { kind: "rotated" | "grace"; userId: string; familyId: string; token: string; expiresAt: Date } | { kind: "invalid" } | { kind: "race" };
    const step: Step = await this.transaction(async manager => {
      const account = await this.userService.lockCredentials(manager, found.userId);
      const row = await this.refreshTokens.lockByHash(manager, tokenHash);
      if (!row) return { kind: "invalid" };
      if (!account || !account.isActive) {
        await this.refreshTokens.revokeFamily(manager, row.familyId, now, RefreshTokenRevocation.ACCOUNT_DISABLED);
        return { kind: "invalid" };
      }
      if (row.revokedAt) {
        const graceMs = authConfig().refreshGraceSeconds * 1000;
        if (row.revokedReason === RefreshTokenRevocation.ROTATED && now.getTime() - row.revokedAt.getTime() <= graceMs) {
          const cached = this.grace.get(tokenHash.toString("hex"));
          if (cached && cached.until >= now.getTime() && await this.refreshTokens.isTokenActive(manager, cached.successorHash, now)) {
            return { kind: "grace", userId: cached.userId, familyId: cached.familyId, token: cached.successorToken, expiresAt: cached.expiresAt };
          }
          // Benign race whose successor is unknown here (other instance or restart): refuse without revoking.
          return { kind: "race" };
        }
        await this.refreshTokens.revokeFamily(manager, row.familyId, now, RefreshTokenRevocation.REUSE_DETECTED);
        return { kind: "invalid" };
      }
      if (row.expiresAt.getTime() <= now.getTime()) return { kind: "invalid" };

      const successor = await this.createSession(manager, row.userId, row.familyId, row.expiresAt, now, client);
      if (!(await this.refreshTokens.markRotated(manager, row.id, successor.id, now))) {
        throw unauthorized();
      }
      this.rememberSuccessor(tokenHash, successor.token, row.userId, row.familyId, row.expiresAt, now);
      return { kind: "rotated", userId: row.userId, familyId: row.familyId, token: successor.token, expiresAt: row.expiresAt };
    });

    if (step.kind === "invalid") return { ok: false, clearCookie: true };
    if (step.kind === "race") return { ok: false, clearCookie: false };
    try {
      return { ok: true, session: await this.issue(step.userId, step.familyId, step.token, step.expiresAt) };
    } catch {
      // The account became unusable between the commit and the profile read.
      return { ok: false, clearCookie: true };
    }
  }

  /** Idempotent: revokes the session of a known cookie; an absent or unknown cookie changes nothing. */
  async logout(token: string | undefined): Promise<void> {
    if (!token || !REFRESH_TOKEN_FORMAT.test(token)) return;
    const found = await this.persistence.execute(() => this.refreshTokens.findByHash(this.dataSource.manager, sha256(token)));
    if (!found) return;
    await this.transaction(async manager => {
      await this.userService.lockForUpdate(manager, found.userId);
      await this.refreshTokens.revokeFamily(manager, found.familyId, new Date(), RefreshTokenRevocation.LOGOUT);
    });
  }

  /** Revokes every session of the account (all devices). */
  async logoutAll(userId: string): Promise<void> {
    await this.transaction(async manager => {
      await this.userService.lockForUpdate(manager, userId);
      await this.refreshTokens.revokeAllForUser(manager, userId, new Date(), RefreshTokenRevocation.LOGOUT_ALL);
    });
  }

  /**
   * Bearer validation (JwtStrategy): the session (sid) must still be active and the account active; roles and the
   * employee profile are reloaded on every request. issuedAt (iat) must not precede the last password change.
   */
  async validateJwtUser(id: unknown, issuedAt?: unknown, sessionId?: unknown): Promise<CurrentUser> {
    if (typeof id !== "string" || typeof sessionId !== "string") throw unauthorized();
    const active = await this.persistence.execute(() =>
      this.refreshTokens.isSessionActive(this.dataSource.manager, sessionId, id, new Date()));
    if (!active) throw unauthorized();
    const currentUser = await this.userService.loadActor(id, typeof issuedAt === "number" ? issuedAt : undefined);
    if (!currentUser) throw unauthorized();
    return currentUser;
  }

  /** Public profile of GET /auth/me and of every session response. */
  async getAuthUser(userId: string): Promise<AuthUserDto> {
    const actor = await this.userService.loadActor(userId, null);
    if (!actor) throw unauthorized();
    const roles: AuthRoleCode[] = [];
    if (actor.isAdmin) roles.push("ADMIN");
    if (actor.isEmployee) roles.push("EMPLOYEE");
    if (actor.isClient) roles.push("CLIENT");
    return { id: actor.id, name: actor.name, email: actor.email, roles, profilePictureUrl: actor.profilePictureUrl ?? null, mustChangePassword: false };
  }

  /**
   * Wrong current password, mismatched confirmation and an unchanged password are 400 INVALID_VALUE (never 401, so
   * clients keep the session). In one transaction: new hash and password_changed_at, pending reset tokens
   * invalidated, every session revoked and a new session created; it is returned after the commit.
   */
  async changePassword(id: string, oldPassword: string, newPassword: string, confirmNewPassword: string, client: ClientContext): Promise<IssuedSession> {
    const user = await this.userService.findForAuthentication({ id });
    if (!user || !user.isActive) throw unauthorized();
    if (newPassword !== confirmNewPassword) throw applicationError(ErrorMetadata.INVALID_VALUE, AuthMessages.PASSWORD_CONFIRMATION_MISMATCH);
    if (!(await verifyPassword(oldPassword, user.passwordHash))) throw applicationError(ErrorMetadata.INVALID_VALUE, AuthMessages.INVALID_OLD_PASSWORD);
    if (newPassword === oldPassword) throw applicationError(ErrorMetadata.INVALID_VALUE, AuthMessages.PASSWORD_UNCHANGED);

    const passwordHash = await hashPassword(newPassword);
    const now = new Date();
    const created = await this.transaction(async manager => {
      // The UPDATE of vc_users takes the account row lock before the token tables are touched (users -> tokens). It
      // only applies over the hash the current password was verified against: a change or reset committed meanwhile wins.
      if (!(await this.userService.setPasswordHash(manager, user.id, passwordHash, now, user.passwordHash))) {
        // The hash changed meanwhile. A sign-in may only have upgraded its bcrypt cost (same password): apply the change
        // over the current hash when the current password still matches it, under the account lock.
        const current = await this.userService.lockCredentials(manager, user.id);
        const sameSecret = !!current && current.isActive && await verifyPassword(oldPassword, current.passwordHash);
        if (!sameSecret || !(await this.userService.setPasswordHash(manager, user.id, passwordHash, now, current.passwordHash))) throw unauthorized();
      }
      await this.resetTokenRepo.invalidatePending(manager, user.id, now);
      await this.refreshTokens.revokeAllForUser(manager, user.id, now, RefreshTokenRevocation.PASSWORD_CHANGED);
      return this.createSession(manager, user.id, randomUUID(), new Date(now.getTime() + authConfig().refreshTokenTtlDays * 86_400_000), now, client);
    });
    // now is stored exactly (datetime2(7)), so an iat >= its second is accepted by loadActor.
    return this.issue(user.id, created.familyId, created.token, created.expiresAt, now);
  }

  /**
   * Always answers PASSWORD_RESET_REQUESTED immediately: the whole issuance (account lookup, limit, invalidation,
   * insert and email) runs in the background, so unknown, inactive or deleted accounts, the per-account limit and
   * database or SMTP failures are indistinguishable, also in response time.
   */
  async forgotPassword(email: string) {
    void this.issuePasswordResetInBackground(email);
    return null;
  }

  /** Never rejects (no unhandled rejection); failures are logged as a constant, never the address or the token. */
  protected issuePasswordResetInBackground(email: string): Promise<void> {
    return this.issuePasswordReset(email).catch(() => this.logger.error(AuthMessages.PASSWORD_RESET_FAILED));
  }

  private async issuePasswordReset(email: string): Promise<void> {
    const normalized = normalizeEmail(email);
    if (typeof normalized !== "string" || !normalized) return;
    const user = await this.userService.findForAuthentication({ email: normalized });
    if (!user || !user.isActive) return;

    const now = new Date();
    const token = await this.transaction(async manager => {
      // Lock order users -> tokens; the account lock also serializes concurrent requests for the per-account limit.
      if (!(await this.userService.lockForUpdate(manager, user.id))) return null;
      const since = new Date(now.getTime() - RESET_TOKEN_WINDOW_MS);
      if (await this.resetTokenRepo.countCreatedSince(manager, user.id, since) >= RESET_TOKENS_PER_WINDOW) return null;
      // Earlier links stop working; rows are kept (used_at) so created_at still counts toward the limit.
      await this.resetTokenRepo.invalidatePending(manager, user.id, now);
      const generated = generateResetToken(now);
      await this.resetTokenRepo.issue(manager, user.id, generated.tokenHash, generated.expiresAt, now);
      return generated.token;
    });
    if (!token) return;

    await this.emailService.sendResetPasswordEmail(user.email, token)
      .catch(() => this.logger.error(AuthMessages.RESET_EMAIL_FAILED));
  }

  /**
   * Consumes the token and sets the new password atomically, revoking every session of the account. Unknown,
   * expired and used tokens, and accounts that are inactive or deleted, all fail with the same message and leave
   * the database unchanged. Also sets the first password of accounts created by staff (welcome link).
   *
   * Only after the commit, the sign-in limits of the account's email are cleared, so the owner can sign in at once.
   */
  async resetPassword(
    resetToken: string,
    newPassword: string,
    confirmNewPassword: string
  ) {
    if (newPassword !== confirmNewPassword) {
      throw applicationError(ErrorMetadata.INVALID_VALUE, AuthMessages.PASSWORD_CONFIRMATION_MISMATCH);
    }
    const tokenHash = hashResetToken(resetToken);
    const passwordHash = await hashPassword(newPassword);
    const now = new Date();

    const email = await this.transaction(async manager => {
      // Users-first like every other flow: the user id is read from the token without locks, the account row is
      // locked, and only then is the token consumed (re-checking user, pending and expiry atomically).
      const userId = await this.resetTokenRepo.findPendingUserId(manager, tokenHash, now);
      if (!userId) throw applicationError(ErrorMetadata.INVALID_VALUE, AuthMessages.INVALID_RESET_TOKEN);
      await this.userService.lockForUpdate(manager, userId);
      if (!(await this.resetTokenRepo.consume(manager, tokenHash, userId, now))) {
        throw applicationError(ErrorMetadata.INVALID_VALUE, AuthMessages.INVALID_RESET_TOKEN);
      }
      if (!(await this.userService.setPasswordHash(manager, userId, passwordHash, now))) {
        throw applicationError(ErrorMetadata.INVALID_VALUE, AuthMessages.INVALID_RESET_TOKEN);
      }
      await this.resetTokenRepo.invalidatePending(manager, userId, now);
      await this.refreshTokens.revokeAllForUser(manager, userId, now, RefreshTokenRevocation.PASSWORD_RESET);
      // Read here, not after the commit: a failed read must not turn a completed reset into an error.
      return this.userService.accountEmail(manager, userId);
    });
    if (email) clearLoginLimits(email);

    return null;
  }

  /** Inserts a refresh token of the session familyId (a new one for sign-in, the same one for rotation). */
  private async createSession(manager: EntityManager, userId: string, familyId: string, expiresAt: Date, now: Date, client: ClientContext) {
    const token = randomBytes(32).toString("base64url");
    const id = randomUUID();
    await this.refreshTokens.insert(manager, {
      id, userId, familyId, tokenHash: sha256(token), createdAt: now, expiresAt,
      userAgent: client.userAgent, ipAddress: client.ipAddress,
    });
    return { id, token, familyId, expiresAt };
  }

  private rememberSuccessor(rotatedHash: Buffer, successorToken: string, userId: string, familyId: string, expiresAt: Date, now: Date) {
    const nowMs = now.getTime();
    for (const [key, entry] of this.grace) if (entry.until < nowMs) this.grace.delete(key);
    this.grace.set(rotatedHash.toString("hex"), {
      successorToken, successorHash: sha256(successorToken), userId, familyId, expiresAt,
      until: nowMs + authConfig().refreshGraceSeconds * 1000,
    });
  }

  /**
   * Access JWT: sub, sid (session), jti, iat, exp. With minIssuedAt the iat is never earlier than that instant's
   * second, so a token issued right after a password change passes isIssuedAfterPasswordChange.
   */
  private async issue(userId: string, familyId: string, refreshToken: string, refreshExpiresAt: Date, minIssuedAt?: Date): Promise<IssuedSession> {
    const user = await this.getAuthUser(userId);
    const expiresIn = authConfig().accessTokenTtlSeconds;
    const payload: { sub: string; sid: string; jti: string; iat?: number } = { sub: userId, sid: familyId, jti: randomUUID() };
    if (minIssuedAt) payload.iat = Math.max(Math.floor(Date.now() / 1000), Math.floor(minIssuedAt.getTime() / 1000));
    const accessToken = this.jwtService.sign(payload, { expiresIn });
    return { body: { accessToken, tokenType: "Bearer", expiresIn, user }, refreshToken, refreshExpiresAt };
  }
}
