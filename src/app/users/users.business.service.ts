import { applicationError } from "src/app/core/exceptions/application-error";
import { ErrorMetadata } from "src/app/core/enums/error-metadata.enum";
import { UsersConflictMessages, UsersMessages } from "./users.messages";
import { PersistenceService } from "../core/persistence/persistence.service";
import { Injectable, Logger } from "@nestjs/common";
import { DataSource, EntityManager, FindOptionsWhere, In, MssqlParameter, Not, Repository } from "typeorm";
import { UsersEntity } from "./entities/users.entity";
import { InjectRepository } from "@nestjs/typeorm";
import { UpdateUserDto } from "./dto/update-user.dto";
import { CreateUserDto } from "./dto/create-user.dto";
import { generateRandomPassword } from "../core/generated/genarate-random.password";
import { EmailService } from "src/email/email.service";
import { generateResetToken } from "../core/generated/generate-reset-token";
import { CreateClientDto } from "./dto/create-client.dto";
import { ListUsersQueryDto } from "./dto/list-users-query.dto";
import { Actor } from "../core/authorization";
import { SystemRole } from "../core/enums/system-role.enum";
import { SystemSettingsService } from "../system-settings/system-settings.service";
import { RoleMembershipService } from "../roles/role-membership.service";
import { RoleEntity } from "../roles/entities/role.entity";
import { UserRoleEntity } from "../roles/entities/user-role.entity";
import { EmployeeEntity } from "../employees/entities/employee.entity";
import { ResetTokenEntity } from "src/auth/entities/reset-token.entity";
import { RefreshTokenRevocation } from "src/auth/entities/refresh-token.entity";
import { revokeUserSessions } from "src/auth/repository/refresh-token.repository";
import { hashPassword } from "src/auth/password-policy";
import { authConfig } from "src/auth/auth.config";
import { catalogSummary, normalizeEmail, normalizeId, todayKey } from "../core/catalog";
import { serializeAccount, serializeEmployee } from "../employees/employee.serializer";
import { CLINIC_POLICY } from "../reservation/reservation-policy";
import { isEmploymentActive } from "../employees/employee-status";
import { utcInstantParam, uuidParam } from "../core/persistence/sql-params";
import { findOpenReservations, openReservationsConflict } from "../reservation/open-reservations";
import { AnimalAccessService } from "../animal-owners/animal-access.service";
import { AnimalOwnerEndReason } from "../animal-owners/enums/animal-owner-end-reason.enum";

/**
 * JWT iat is in whole seconds: a token is valid when issued in the same second as the password change or later,
 * so the login right after a change is never rejected. Without password_changed_at every token is accepted.
 */
export function isIssuedAfterPasswordChange(issuedAt: number | undefined, passwordChangedAt: Date | null | undefined): boolean {
  if (!passwordChangedAt) return true;
  return typeof issuedAt === "number" && issuedAt >= Math.floor(passwordChangedAt.getTime() / 1000);
}

/** Roles assignable while creating an account; the administrator role is only granted through PUT roles or the seed. */
export type AccountSystemRole = typeof SystemRole.EMPLOYEE | typeof SystemRole.CLIENT;

/** Account attributes accepted when creating a user. */
export type NewAccount = {
  name: string; email: string; password?: string; phone?: string | null; birthDate?: string | null; nif?: string | null;
  profilePictureUrl?: string | null; description?: string | null; notes?: string | null;
};

@Injectable()
export class UsersBusinessService {
  private readonly logger = new Logger(UsersBusinessService.name);

  constructor(
    private readonly persistence: PersistenceService,
    private readonly dataSource: DataSource,
    @InjectRepository(UsersEntity)
    private readonly usersRepository: Repository<UsersEntity>,
    @InjectRepository(EmployeeEntity)
    private readonly employeesRepository: Repository<EmployeeEntity>,
    private readonly emailService: EmailService,
    private readonly settings: SystemSettingsService,
    private readonly membership: RoleMembershipService,
    private readonly animalAccess: AnimalAccessService,
  ) {}

  private transaction<T>(work: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.persistence.execute(() => this.dataSource.transaction(work));
  }

  async getAll(query: ListUsersQueryDto = new ListUsersQueryDto()) {
    return this.persistence.execute(() => this.usersRepository.find({
      where: { email: query.email, userRoles: query.roleId ? { roleId: query.roleId } : undefined },
      select: ["id", "name", "email", "isActive"],
      skip: query.skip,
      take: query.take,
      order: { id: "ASC" },
    }));
  }

  async findAllClients(): Promise<UsersEntity[]> {
    const clientRoleId = await this.settings.resolveRoleId(SystemRole.CLIENT);
    return this.persistence.execute(() => this.usersRepository.find({
      where: { userRoles: { roleId: clientRoleId } },
      select: ["id", "name", "email", "createdAt", "phone", "nif", "birthDate"],
      order: { name: "ASC", id: "ASC" },
    }));
  }

  async findForAuthentication(where: FindOptionsWhere<UsersEntity>) {
    return this.persistence.execute(() => this.usersRepository.findOne({
      where,
      select: ["id", "name", "email", "passwordHash", "isActive"],
    }));
  }

  async findOneOrFail(where: FindOptionsWhere<UsersEntity> | FindOptionsWhere<UsersEntity>[]) {
    const user = await this.persistence.execute(() => this.usersRepository.findOne({ where }));
    if (!user) throw applicationError(ErrorMetadata.NOT_FOUND, UsersMessages.USER_NOT_FOUND);
    return user;
  }

  /**
   * Authenticated caller: active roles only, system-role flags resolved through settings. Staff access
   * through EMPLOYEE also needs an active employee profile (termination absent or after today), so a
   * termination date that passes without any save takes effect immediately; in that case the EMPLOYEE
   * role id is also left out of roleIds so @Roles(EMPLOYEE) denies access.
   */
  async loadActor(id: string, issuedAt?: number | null): Promise<(Actor & { email: string; name: string; profilePictureUrl: string | null }) | null> {
    const user = await this.persistence.execute(() => this.usersRepository.findOne({ where: { id } }));
    if (!user || !user.isActive) return null;
    // issuedAt null: server-side read of the profile (no token to check), e.g. the user of a session response.
    if (issuedAt !== null && !isIssuedAfterPasswordChange(issuedAt, user.passwordChangedAt)) return null;
    const heldRoleIds = (await this.membership.activeRolesOf(user.id)).map(role => normalizeId(role.id));
    const flags = await this.settings.systemRoleFlags(heldRoleIds);
    const employee = await this.persistence.execute(() => this.employeesRepository.findOne({
      where: { userId: user.id }, select: { id: true, terminationDate: true },
    }));
    const isEmployee = flags.isEmployee && !!employee && isEmploymentActive(employee.terminationDate);
    let roleIds = heldRoleIds;
    if (flags.isEmployee && !isEmployee) {
      const employeeRoleId = await this.settings.resolveRoleId(SystemRole.EMPLOYEE);
      roleIds = heldRoleIds.filter(roleId => roleId !== employeeRoleId);
    }
    return { id: user.id, email: user.email, name: user.name, profilePictureUrl: user.profilePictureUrl ?? null, roleIds, ...flags, isEmployee, employeeId: employee?.id ?? null };
  }

  /** Contract of GET /api/vetcare/auth/me: account, active roles and employee profile (or null). */
  async getAccountProfile(id: string) {
    const user = await this.findOneOrFail({ id });
    const roles = await this.membership.activeRolesOf(user.id);
    const employee = await this.persistence.execute(() => this.employeesRepository.findOne({
      where: { userId: user.id }, relations: { jobTitleLinks: { jobTitle: true } },
    }));
    return { ...serializeAccount(user), roles: roles.map(catalogSummary), employee: employee ? serializeEmployee(employee) : null };
  }

  /** Database filtered unique indexes remain the final arbiter; this gives a clearer early 409. */
  private async assertUniqueIdentity(manager: EntityManager, email?: string, nif?: string | null, excludeId?: string) {
    const where: FindOptionsWhere<UsersEntity>[] = [];
    if (email) where.push(excludeId ? { email, id: Not(excludeId) } : { email });
    if (nif) where.push(excludeId ? { nif, id: Not(excludeId) } : { nif });
    if (where.length && await manager.findOne(UsersEntity, { where })) {
      throw applicationError(ErrorMetadata.ALREADY_EXISTS, UsersMessages.EMAIL_OR_NIF_ALREADY_EXISTS);
    }
  }

  private assertBirthDate(birthDate: string | null | undefined) {
    if (birthDate && birthDate > todayKey(CLINIC_POLICY.timeZone)) throw applicationError(ErrorMetadata.INVALID_VALUE, UsersMessages.FUTURE_BIRTH_DATE);
  }

  /**
   * Creates a user with the given system roles inside the caller's transaction.
   * Without a password a random one is hashed and a reset token is issued for the welcome email.
   */
  async createAccount(manager: EntityManager, data: NewAccount, roles: AccountSystemRole[], assignedBy: string | null): Promise<{ user: UsersEntity; resetToken: string | null }> {
    const email = normalizeEmail(data.email) as string;
    this.assertBirthDate(data.birthDate);
    await this.assertUniqueIdentity(manager, email, data.nif);
    const passwordHash = await hashPassword(data.password ?? generateRandomPassword());
    const user = await manager.save(manager.create(UsersEntity, {
      name: data.name.trim(), email, passwordHash, phone: data.phone ?? null, birthDate: data.birthDate ?? null,
      nif: data.nif ?? null, profilePictureUrl: data.profilePictureUrl ?? null,
      description: data.description ?? null, notes: data.notes ?? null, isActive: true,
    }));
    const roleIds = await this.settings.resolveRoleIds(roles);
    if (roleIds.length) await manager.insert(UserRoleEntity, roleIds.map(roleId => ({ userId: user.id, roleId, assignedBy })));
    let resetToken: string | null = null;
    if (data.password === undefined) {
      // Only the hash is stored; the plain token is returned for the welcome ("set your password") email, which
      // lives longer than a recovery token (AUTH_WELCOME_TOKEN_TTL_HOURS) and is consumed by PUT /auth/reset-password.
      const now = new Date();
      const generated = generateResetToken(now, authConfig().welcomeTokenTtlHours * 60 * 60 * 1000);
      resetToken = generated.token;
      await manager.insert(ResetTokenEntity, { userId: user.id, tokenHash: generated.tokenHash, expiresAt: generated.expiresAt, createdAt: now, usedAt: null });
    }
    return { user, resetToken };
  }

  async create(data: CreateUserDto) {
    // Public registration: no authenticated actor, so assigned_by stays null.
    const { user } = await this.transaction(manager => this.createAccount(manager, data, [SystemRole.CLIENT], null));
    return serializeAccount(user);
  }

  async createClient(data: CreateClientDto, actor: Actor | null) {
    await this.transaction(async manager => {
      const { user, resetToken } = await this.createAccount(manager, data, [SystemRole.CLIENT], actor?.id ?? null);
      // Last step before the commit: a failed send (503) rolls the account back. See EmailService.sendWelcomeEmail.
      await this.emailService.sendClientWelcomeEmail(user.email, resetToken!);
    });
    return null;
  }

  async update(id: string, data: UpdateUserDto, actor: Actor) {
    if (!actor.isAdmin && (data.email !== undefined || data.isActive !== undefined)) {
      throw applicationError(ErrorMetadata.FORBIDDEN, UsersMessages.ADMIN_ONLY_FIELDS);
    }
    if (data.name === null || data.email === null || data.isActive === null) throw applicationError(ErrorMetadata.INVALID_VALUE, UsersMessages.NULL_REQUIRED_FIELD);
    this.assertBirthDate(data.birthDate);
    await this.transaction(async manager => {
      // Account row locked first (UPDLOCK): lock order account -> employee profile, as in delete.
      const user = await manager.findOne(UsersEntity, { where: { id }, lock: { mode: "pessimistic_write" } });
      if (!user) throw applicationError(ErrorMetadata.NOT_FOUND, UsersMessages.USER_NOT_FOUND);
      const email = data.email !== undefined ? normalizeEmail(data.email) as string : undefined;
      await this.assertUniqueIdentity(manager, email !== user.email ? email : undefined, data.nif !== user.nif ? data.nif : undefined, user.id);
      if (data.isActive === false && user.isActive) {
        await this.assertNoOpenReservations(manager, user.id);
        await this.assertAnotherAdminRemains(manager, user.id);
      }
      if (data.name !== undefined) user.name = data.name.trim();
      if (email !== undefined) user.email = email;
      for (const key of ["nif", "phone", "birthDate", "profilePictureUrl", "description", "notes"] as const) {
        if (data[key] !== undefined) user[key] = data[key] ?? null;
      }
      if (data.isActive !== undefined) user.isActive = data.isActive;
      await manager.save(user);
      // A deactivated account loses its sessions at once (access tokens are also refused by loadActor).
      if (data.isActive === false) await revokeUserSessions(manager, user.id, new Date(), RefreshTokenRevocation.ACCOUNT_DISABLED);
    });
    return null;
  }

  /**
   * Locks the account row (UPDLOCK, ROWLOCK) until the caller's transaction ends. Lock order for every flow that
   * writes vc_reset_tokens: vc_users row first, then vc_reset_tokens (see AuthService).
   */
  async lockForUpdate(manager: EntityManager, id: string): Promise<boolean> {
    const rows: unknown[] = await manager.query(
      "SELECT 1 AS [locked] FROM [dbo].[vc_users] WITH (UPDLOCK, ROWLOCK) WHERE [id] = @0",
      [uuidParam(id)],
    );
    return rows?.length === 1;
  }

  /** Stored email of the account, read in the caller's transaction; null when the row does not exist. */
  async accountEmail(manager: EntityManager, id: string): Promise<string | null> {
    const rows: { email: string }[] = await manager.query("SELECT [email] FROM [dbo].[vc_users] WHERE [id] = @0", [uuidParam(id)]);
    return rows?.[0]?.email ?? null;
  }

  /**
   * Locks the account row (UPDLOCK, ROWLOCK) and returns its credential state, or null for a missing or soft-deleted
   * account. Used by sign-in and refresh to re-check the account under the lock that serializes them with password
   * changes, resets and deactivation (users -> refresh tokens order).
   */
  async lockCredentials(manager: EntityManager, id: string): Promise<{ passwordHash: string; isActive: boolean } | null> {
    const rows: { password_hash: string; is_active: boolean | number }[] = await manager.query(
      "SELECT [password_hash], [is_active] FROM [dbo].[vc_users] WITH (UPDLOCK, ROWLOCK) WHERE [id] = @0 AND [deleted_at] IS NULL",
      [uuidParam(id)],
    );
    if (rows?.length !== 1) return null;
    return { passwordHash: rows[0].password_hash, isActive: rows[0].is_active === true || rows[0].is_active === 1 };
  }

  /**
   * Sets the password hash and password_changed_at (which revokes JWTs issued before it) inside the caller's
   * transaction, only for an active, non-deleted account. With expectedHash the update also requires the stored hash
   * to be exactly that one (the hash the current password was verified against), so a concurrent change or reset that
   * committed in between is never overwritten. Returns false when no row was updated.
   */
  async setPasswordHash(manager: EntityManager, id: string, passwordHash: string, now: Date, expectedHash?: string): Promise<boolean> {
    const params = [new MssqlParameter(passwordHash, "nvarchar", 255), utcInstantParam(now), uuidParam(id)];
    if (expectedHash !== undefined) params.push(new MssqlParameter(expectedHash, "nvarchar", 255));
    const rows: unknown[] = await manager.query(
      "UPDATE [dbo].[vc_users] SET [password_hash] = @0, [password_changed_at] = @1, [updated_at] = @1 OUTPUT inserted.[id] " +
      "WHERE [id] = @2 AND [deleted_at] IS NULL AND [is_active] = 1" +
      (expectedHash !== undefined ? " AND [password_hash] COLLATE Latin1_General_100_BIN2 = @3" : ""),
      params,
    );
    return rows?.length === 1;
  }

  /**
   * Replaces only the stored hash by a stronger hash of the same password (bcrypt cost upgrade on sign-in), inside the
   * caller's transaction and over exactly expectedHash. password_changed_at and updated_at stay as they are, so access
   * tokens and sessions remain valid. Returns false when no row was updated.
   */
  async upgradePasswordHash(manager: EntityManager, id: string, passwordHash: string, expectedHash: string): Promise<boolean> {
    const rows: unknown[] = await manager.query(
      "UPDATE [dbo].[vc_users] SET [password_hash] = @0 OUTPUT inserted.[id] " +
      "WHERE [id] = @1 AND [deleted_at] IS NULL AND [is_active] = 1 AND [password_hash] COLLATE Latin1_General_100_BIN2 = @2",
      [new MssqlParameter(passwordHash, "nvarchar", 255), uuidParam(id), new MssqlParameter(expectedHash, "nvarchar", 255)],
    );
    return rows?.length === 1;
  }

  /**
   * Soft-deletes the account and removes its reset tokens explicitly (no cascading FK). An active
   * employee profile (locked for the check) must be terminated or deleted first. While the account is the active
   * primary tutor of non-deleted animals the deletion is refused (409 with the number of animals in the message: transfer
   * them first); its active secondary tutorships are closed in the same transaction (end_reason ACCOUNT_DELETED).
   */
  async delete(id: string, actor?: Actor) {
    await this.transaction(async manager => {
      // Account row locked first (UPDLOCK): same users -> reset tokens order as the password flows.
      const user = await manager.findOne(UsersEntity, { where: { id }, lock: { mode: "pessimistic_write" } });
      if (!user) throw applicationError(ErrorMetadata.NOT_FOUND, UsersMessages.USER_NOT_FOUND);
      const profile = await manager.findOne(EmployeeEntity, { where: { userId: user.id }, lock: { mode: "pessimistic_write" } });
      if (profile && isEmploymentActive(profile.terminationDate)) throw applicationError(ErrorMetadata.CONFLICT, UsersMessages.ACTIVE_EMPLOYEE_PROFILE);
      await this.assertNoOpenReservations(manager, user.id, profile);
      await this.assertAnotherAdminRemains(manager, user.id);
      await this.releaseTutorships(manager, user.id, AnimalOwnerEndReason.ACCOUNT_DELETED, actor?.id ?? null);
      await manager.delete(ResetTokenEntity, { user: { id: user.id } });
      await revokeUserSessions(manager, user.id, new Date(), RefreshTokenRevocation.ACCOUNT_DELETED);
      await manager.softDelete(UsersEntity, { id: user.id });
    });
  }

  /**
   * 409 (count in the message only) while the account is the client of, or (through its employee profile) assigned to,
   * PENDING/CONFIRMED reservations not yet finished; nothing is cancelled automatically. Requires the account row
   * locked by the caller; the employee profile is locked here (account -> employee profile). Reservation creation
   * locks the client account and assignment/confirmation lock the profile, so no open reservation can appear
   * between this check and the commit of the deactivation or deletion.
   */
  private async assertNoOpenReservations(manager: EntityManager, userId: string, lockedProfile?: EmployeeEntity | null) {
    const asClient = await findOpenReservations(manager, { clientId: userId });
    if (asClient.length) throw openReservationsConflict("CLIENT_HAS_OPEN_RESERVATIONS", UsersConflictMessages.clientOpenReservations, asClient);
    const profile = lockedProfile !== undefined
      ? lockedProfile
      : await manager.findOne(EmployeeEntity, { where: { userId }, lock: { mode: "pessimistic_write" } });
    if (!profile) return;
    const assigned = await findOpenReservations(manager, { employeeId: profile.id });
    if (assigned.length) throw openReservationsConflict("EMPLOYEE_HAS_OPEN_RESERVATIONS", UsersConflictMessages.employeeOpenReservations, assigned);
  }

  /**
   * The account stops being able to be a tutor (deletion, loss of CLIENT): 409 (number of animals in the message)
   * while it is the active primary tutor of non-deleted animals, or (409 TUTOR_HAS_OPEN_RESERVATIONS) while it is the
   * client of open reservations of animals it co-tutors; otherwise its active secondary tutorships are closed.
   * Requires the account row locked by the caller: every flow that opens a tutorship for an account locks that account
   * first (animal -> account -> vc_animal_owners), so none can be opened between this check and the commit.
   */
  private async releaseTutorships(manager: EntityManager, userId: string, reason: AnimalOwnerEndReason, actorId: string | null) {
    const animalIds = await this.animalAccess.primaryAnimalIdsOf(manager, userId);
    if (animalIds.length) {
      throw applicationError(ErrorMetadata.IN_USE, UsersConflictMessages.primaryTutorOfAnimals(animalIds.length), undefined, { code: "PRIMARY_TUTOR_OF_ANIMALS" });
    }
    // Open reservations booked by the account for animals it co-tutors would be left with a client who is no longer
    // a tutor: refused (409); end the tutorship with transferFutureReservations or cancel them first.
    const secondaryOf = new Set((await this.animalAccess.secondaryAnimalIdsOf(manager, userId)).map(id => id.toLowerCase()));
    if (secondaryOf.size) {
      const blocking = (await findOpenReservations(manager, { clientId: userId }))
        .filter(reservation => secondaryOf.has(reservation.animalId.toLowerCase()));
      if (blocking.length) throw openReservationsConflict("TUTOR_HAS_OPEN_RESERVATIONS", UsersConflictMessages.secondaryTutorOpenReservations, blocking);
    }
    await this.animalAccess.closeSecondaryTutorships(manager, userId, reason, actorId);
  }

  async getRoles(id: string) {
    const user = await this.findOneOrFail({ id });
    return { userId: user.id, roles: (await this.membership.activeRolesOf(user.id)).map(catalogSummary) };
  }

  /**
   * Replaces the set of roles of a user atomically. Kept assignments are untouched (original
   * assigned_by and created_at preserved); only removed rows are deleted and new rows inserted.
   * Keeps at least one active administrator and keeps EMPLOYEE in step with an active employee profile.
   */
  async replaceRoles(id: string, roleIds: string[], actor: Actor) {
    const ids = [...new Set(roleIds.map(normalizeId))];
    const result = await this.transaction(async manager => {
      // Account row locked (UPDLOCK) so a concurrent deactivation cannot slip between the check and the insert.
      const user = await manager.findOne(UsersEntity, { where: { id }, lock: { mode: "pessimistic_write" } });
      if (!user) throw applicationError(ErrorMetadata.NOT_FOUND, UsersMessages.USER_NOT_FOUND);
      const currentRows = await manager.find(UserRoleEntity, { where: { userId: user.id } });
      const current = new Set(currentRows.map(row => normalizeId(row.roleId)));
      const roles = ids.length ? await manager.find(RoleEntity, { where: { id: In(ids) } }) : [];
      // Existing assignments of since-deactivated roles may be kept; new ones need active roles.
      if (roles.length !== ids.length || roles.some(role => !role.isActive && !current.has(normalizeId(role.id)))) {
        throw applicationError(ErrorMetadata.INVALID_VALUE, UsersMessages.INVALID_ROLES);
      }
      const [adminRoleId, employeeRoleId, clientRoleId] = await this.settings.resolveRoleIds([SystemRole.ADMIN, SystemRole.EMPLOYEE, SystemRole.CLIENT]);
      if (current.has(adminRoleId) && !ids.includes(adminRoleId)) await this.assertAnotherAdminRemains(manager, user.id);
      // Tutors must hold CLIENT: losing it is refused for a primary tutor and closes secondary tutorships (ROLE_CHANGED).
      if (current.has(clientRoleId) && !ids.includes(clientRoleId)) await this.releaseTutorships(manager, user.id, AnimalOwnerEndReason.ROLE_CHANGED, actor.id);
      await this.assertEmployeeRoleMatchesProfile(manager, user.id, current.has(employeeRoleId), ids.includes(employeeRoleId));
      const removed = currentRows.filter(row => !ids.includes(normalizeId(row.roleId))).map(row => row.roleId);
      const added = ids.filter(roleId => !current.has(roleId));
      if (added.length && !user.isActive) throw applicationError(ErrorMetadata.CONFLICT, UsersMessages.INACTIVE_ACCOUNT_ROLES);
      if (removed.length) await manager.delete(UserRoleEntity, { userId: user.id, roleId: In(removed) });
      if (added.length) await manager.insert(UserRoleEntity, added.map(roleId => ({ userId: user.id, roleId, assignedBy: actor.id })));
      return {
        userId: user.id,
        roles: roles.filter(role => role.isActive).map(catalogSummary),
        adminAssigned: added.includes(adminRoleId),
        adminRemoved: removed.some(roleId => normalizeId(roleId) === adminRoleId),
      };
    });
    // Logged after commit so rolled-back changes are never reported.
    const at = new Date().toISOString();
    if (result.adminAssigned) this.logger.log(`Administrator role assigned to user ${result.userId} by ${actor.id} at ${at}`);
    if (result.adminRemoved) this.logger.log(`Administrator role removed from user ${result.userId} by ${actor.id} at ${at}`);
    return { userId: result.userId, roles: result.roles };
  }

  /**
   * EMPLOYEE follows the employee profile: required while it is active, never granted without one.
   * The profile row is locked (UPDLOCK) so the check serializes with PUT /api/vetcare/employees/:id even when
   * reads do not block (READ_COMMITTED_SNAPSHOT).
   */
  private async assertEmployeeRoleMatchesProfile(manager: EntityManager, userId: string, hadRole: boolean, keepsRole: boolean) {
    if (hadRole === keepsRole) return;
    const profile = await manager.findOne(EmployeeEntity, { where: { userId }, lock: { mode: "pessimistic_write" } });
    const active = !!profile && isEmploymentActive(profile.terminationDate);
    if (hadRole && active) throw applicationError(ErrorMetadata.CONFLICT, UsersMessages.EMPLOYEE_ROLE_REQUIRED);
    if (keepsRole && !active) throw applicationError(ErrorMetadata.CONFLICT, UsersMessages.EMPLOYEE_ROLE_WITHOUT_PROFILE);
  }

  /**
   * Called before a user may stop being an effective administrator (role removal,
   * deactivation, deletion). Locks the administrator role row to serialize concurrent changes.
   */
  private async assertAnotherAdminRemains(manager: EntityManager, userId: string) {
    const adminRoleId = await this.settings.resolveRoleId(SystemRole.ADMIN);
    const isEffectiveAdmin = await manager.count(UserRoleEntity, { where: { userId, roleId: adminRoleId, user: { isActive: true } } });
    if (!isEffectiveAdmin) return;
    await manager.findOne(RoleEntity, { where: { id: adminRoleId }, lock: { mode: "pessimistic_write" } });
    const others = await manager.count(UserRoleEntity, {
      where: { roleId: adminRoleId, userId: Not(userId), user: { isActive: true }, role: { isActive: true } } });
    if (!others) throw applicationError(ErrorMetadata.CONFLICT, UsersMessages.LAST_ADMIN);
  }
}
