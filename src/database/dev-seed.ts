import { isUUID } from "class-validator";
import { DataSource, EntityManager } from "typeorm";
import { normalizeId } from "../app/core/catalog";
import { BreedEntity } from "../app/breeds/entities/breed.entity";
import { ClinicServiceEntity } from "../app/clinic-services/entities/clinic-service.entity";
import { EmployeeServiceEntity } from "../app/clinic-services/entities/employee-service.entity";
import { EmployeeScheduleEntity } from "../app/employee-schedules/entities/employee-schedule.entity";
import { clinicToday, isEmploymentActive } from "../app/employees/employee-status";
import { EmployeeJobTitleEntity } from "../app/employees/entities/employee-job-title.entity";
import { EmployeeEntity } from "../app/employees/entities/employee.entity";
import { JobTitleEntity } from "../app/job-titles/entities/job-title.entity";
import { RoleEntity } from "../app/roles/entities/role.entity";
import { UserRoleEntity } from "../app/roles/entities/user-role.entity";
import { SpeciesEntity } from "../app/species/entities/species.entity";
import { SystemSettingEntity } from "../app/system-settings/entities/system-setting.entity";
import { SystemSettingCode } from "../app/system-settings/enums/system-setting-code.enum";
import { UsersEntity } from "../app/users/entities/users.entity";
import { hashPassword, meetsPasswordPolicy, PASSWORD_POLICY_MESSAGE } from "../auth/password-policy";

/** User-facing catalog data, in Portuguese like the rest of the persisted data. */
export const DEV_SPECIES: readonly { name: string; breeds: readonly string[] }[] = [
  {
    name: "Cão",
    breeds: [
      "Sem raça definida", "Labrador Retriever", "Golden Retriever", "Pastor Alemão", "Bulldog Francês", "Caniche",
      "Yorkshire Terrier", "Beagle", "Cão de Água Português", "Serra da Estrela",
    ],
  },
  { name: "Gato", breeds: ["Sem raça definida", "Europeu Comum", "Siamês", "Persa", "Maine Coon", "British Shorthair", "Ragdoll"] },
  { name: "Coelho", breeds: ["Sem raça definida", "Anão Holandês", "Belier"] },
  { name: "Ave", breeds: ["Periquito", "Canário", "Caturra", "Papagaio-cinzento"] },
];

export const DEV_SERVICES: readonly { code: string; name: string; durationMinutes: number }[] = [
  { code: "CONSULTA_GERAL", name: "Consulta geral", durationMinutes: 30 },
  { code: "VACINACAO", name: "Vacinação", durationMinutes: 15 },
  { code: "CONSULTA_DE_SEGUIMENTO", name: "Consulta de seguimento", durationMinutes: 20 },
  { code: "DESPARASITACAO", name: "Desparasitação", durationMinutes: 15 },
  { code: "LIMPEZA_DENTARIA", name: "Limpeza dentária", durationMinutes: 60 },
];

/** Both are bookable veterinarians and hold EMPLOYEE, so either account can be used to test that role. */
export const DEV_EMPLOYEES: readonly {
  name: string; email: string; services: readonly string[]; periods: readonly { startTime: string; endTime: string }[];
}[] = [
  {
    name: "Marta Carvalho", email: "marta.carvalho@example.com", services: DEV_SERVICES.map(service => service.code),
    periods: [{ startTime: "09:00", endTime: "13:00" }, { startTime: "14:00", endTime: "18:00" }],
  },
  {
    name: "Tiago Almeida", email: "tiago.almeida@example.com",
    services: ["CONSULTA_GERAL", "VACINACAO", "CONSULTA_DE_SEGUIMENTO", "DESPARASITACAO"],
    periods: [{ startTime: "11:00", endTime: "15:00" }, { startTime: "16:00", endTime: "20:00" }],
  },
];

/** Monday to Friday (0 = Sunday). */
export const DEV_WORKDAYS = [1, 2, 3, 4, 5] as const;

type Environment = Record<string, string | undefined>;

/** localhost, 127.0.0.0/8 or ::1, optionally followed by a SQL Server instance name. */
const LOOPBACK_HOST = /^(localhost|127(\.\d{1,3}){3}|::1)(\\[\w$#-]+)?$/i;

/** Refuses every database that is not explicitly a local development one. Called before any connection is opened. */
export function assertDevSeedAllowed(env: Environment): void {
  if (env.NODE_ENV?.trim().toLowerCase() === "production") {
    throw new Error("Refused: db:seed:dev never runs with NODE_ENV=production.");
  }
  if (!LOOPBACK_HOST.test(env.TYPEORM_HOST ?? "")) {
    throw new Error("Refused: db:seed:dev only runs against a local database; TYPEORM_HOST must be localhost, 127.0.0.1 or ::1.");
  }
  if (!env.SEED_DEV_DATABASE) {
    throw new Error("Refused: set SEED_DEV_DATABASE to the name of the development database (the value of TYPEORM_DATABASE) to allow db:seed:dev.");
  }
  if (env.SEED_DEV_DATABASE !== env.TYPEORM_DATABASE) {
    throw new Error("Refused: SEED_DEV_DATABASE does not match TYPEORM_DATABASE.");
  }
}

/** Password of the accounts to create, or null (unset or empty) to seed the catalog only. An invalid one is an error. */
export function devSeedPassword(env: Environment): string | null {
  const password = env.SEED_DEV_PASSWORD;
  if (!password) return null;
  if (!meetsPasswordPolicy(password)) throw new Error(`SEED_DEV_PASSWORD is not valid; no changes made. ${PASSWORD_POLICY_MESSAGE}.`);
  return password;
}

/** What one run did, by type of data; names identify the rows (never a password). */
class DevSeedSummary {
  private readonly types = new Map<string, { created: string[]; existing: string[] }>();
  /** Existing data left as it was that keeps part of the seed from applying. */
  readonly notes: string[] = [];

  add(type: string, outcome: "created" | "existing", name: string): void {
    if (!this.types.has(type)) this.types.set(type, { created: [], existing: [] });
    this.types.get(type)![outcome].push(name);
  }

  lines(): string[] {
    const counts = [...this.types].map(([type, { created, existing }]) =>
      `${type}: ${created.length} created, ${existing.length} already existing${existing.length ? ` (skipped: ${existing.join(", ")})` : ""}`);
    return [...counts, ...this.notes.map(note => `Note: ${note}`)];
  }
}

/**
 * Inserts only the missing species and breeds. Lookups run in the database, so "same name" means the same as in its
 * unique constraints (collation).
 */
async function seedSpecies(manager: EntityManager, summary: DevSeedSummary): Promise<void> {
  for (const { name, breeds } of DEV_SPECIES) {
    let species = await manager.findOne(SpeciesEntity, { where: { name } });
    summary.add("Species", species ? "existing" : "created", name);
    species ??= await manager.save(manager.create(SpeciesEntity, { name }));
    for (const breed of breeds) {
      const existing = await manager.findOne(BreedEntity, { where: { speciesId: species.id, name: breed } });
      summary.add("Breeds", existing ? "existing" : "created", `${name}/${breed}`);
      if (!existing) await manager.save(manager.create(BreedEntity, { speciesId: species.id, name: breed }));
    }
  }
}

/** Inserts the missing services and returns the row of every seed code (a service with the same name counts as it). */
async function seedServices(manager: EntityManager, summary: DevSeedSummary): Promise<Map<string, ClinicServiceEntity>> {
  const services = new Map<string, ClinicServiceEntity>();
  for (const { code, name, durationMinutes } of DEV_SERVICES) {
    const existing = await manager.findOne(ClinicServiceEntity, { where: { code } })
      ?? await manager.findOne(ClinicServiceEntity, { where: { name }, order: { isActive: "DESC", id: "ASC" } });
    summary.add("Services", existing ? "existing" : "created", existing && existing.code !== code ? `${code} as ${existing.code}` : code);
    if (existing && existing.code !== code) summary.notes.push(`service "${name}" already exists with code ${existing.code}; ${code} was not created.`);
    if (existing && !existing.isActive) summary.notes.push(`service ${existing.code} is inactive and was not reactivated.`);
    services.set(code, existing ?? await manager.save(manager.create(ClinicServiceEntity, { code, name, durationMinutes, isActive: true })));
  }
  return services;
}

/** Id referenced by a system setting; the role or job title must exist and be active. */
async function referencedId(manager: EntityManager, code: SystemSettingCode, entity: typeof RoleEntity | typeof JobTitleEntity): Promise<string> {
  const setting = await manager.findOne(SystemSettingEntity, { where: { code } });
  const id = setting?.value?.trim().toLowerCase();
  if (!id || !isUUID(id)) throw new Error(`System setting ${code} is missing or invalid; no changes made.`);
  const row = await manager.findOne<RoleEntity | JobTitleEntity>(entity, { where: { id } });
  if (!row?.isActive) throw new Error(`${code} does not reference an active row; no changes made.`);
  return id;
}

/**
 * Inserts what is missing of each employee so that GET /availability offers them: active account, active and available
 * profile, qualification for active services and a weekly schedule. Inactive or deleted accounts and terminated
 * profiles are reported and left alone. Rows are locked account -> profile, like the API does.
 */
async function seedEmployees(manager: EntityManager, services: Map<string, ClinicServiceEntity>, passwordHash: string, summary: DevSeedSummary): Promise<void> {
  const roleId = await referencedId(manager, SystemSettingCode.EMPLOYEE_ROLE_ID, RoleEntity);
  const jobTitleId = await referencedId(manager, SystemSettingCode.VETERINARIAN_JOB_TITLE_ID, JobTitleEntity);
  const lock = { mode: "pessimistic_write" } as const;

  for (const { name, email, services: codes, periods } of DEV_EMPLOYEES) {
    const accounts = await manager.find(UsersEntity, { where: { email }, withDeleted: true, lock });
    const account = accounts.find(row => !row.deletedAt) ?? accounts[0];
    summary.add("Accounts", account ? "existing" : "created", email);
    if (account && (account.deletedAt || !account.isActive)) {
      summary.notes.push(`account ${email} is ${account.deletedAt ? "deleted" : "inactive"}; it and its employee data were left unchanged.`);
      continue;
    }
    const userId = (account ?? await manager.save(manager.create(UsersEntity, { email, name, passwordHash, isActive: true }))).id;

    const profile = await manager.findOne(EmployeeEntity, { where: { userId }, lock });
    summary.add("Employees", profile ? "existing" : "created", email);
    if (profile && !isEmploymentActive(profile.terminationDate)) {
      summary.notes.push(`employee ${email} is terminated; it was left unchanged.`);
      continue;
    }
    if (profile && !profile.isAvailableForBookings) summary.notes.push(`employee ${email} is not available for bookings; that was left unchanged.`);
    const employeeId = (profile ?? await manager.save(manager.create(EmployeeEntity, { userId, isAvailableForBookings: true }))).id;

    // assigned_by stays null: there is no authenticated actor in a seed.
    const hasRole = await manager.count(UserRoleEntity, { where: { userId, roleId } }) > 0;
    summary.add("Employee roles", hasRole ? "existing" : "created", email);
    if (!hasRole) await manager.insert(UserRoleEntity, { userId, roleId, assignedBy: null });

    const hasJobTitle = await manager.count(EmployeeJobTitleEntity, { where: { employeeId, jobTitleId } }) > 0;
    summary.add("Veterinarian job titles", hasJobTitle ? "existing" : "created", email);
    if (!hasJobTitle) await manager.insert(EmployeeJobTitleEntity, { employeeId, jobTitleId });

    const qualified = new Set((await manager.find(EmployeeServiceEntity, { where: { employeeId } })).map(row => normalizeId(row.serviceId)));
    for (const code of codes) {
      const service = services.get(code)!;
      const exists = qualified.has(normalizeId(service.id));
      // Same rule as PUT /employees/:id/services: a new qualification needs an active service (already reported).
      if (!exists && !service.isActive) continue;
      summary.add("Qualifications", exists ? "existing" : "created", `${email}/${service.code}`);
      if (!exists) await manager.insert(EmployeeServiceEntity, { employeeId, serviceId: service.id });
    }

    const hasSchedule = await manager.count(EmployeeScheduleEntity, { where: { employeeId } }) > 0;
    summary.add("Weekly schedules", hasSchedule ? "existing" : "created", email);
    if (!hasSchedule) {
      const validFrom = clinicToday();
      await manager.insert(EmployeeScheduleEntity, DEV_WORKDAYS.flatMap(dayOfWeek =>
        periods.map(period => ({ employeeId, dayOfWeek, ...period, validFrom, validUntil: null }))));
    }
  }
}

/**
 * Seeds a local development database in one transaction: the catalog always, the employees only with a password. Every
 * guard and the password are checked before connecting. Existing rows are never changed. Sends no email.
 */
export async function runDevSeed(dataSource: DataSource, env: Environment, log: (line: string) => void): Promise<void> {
  assertDevSeedAllowed(env);
  const password = devSeedPassword(env);
  const passwordHash = password === null ? null : await hashPassword(password);
  await dataSource.initialize();
  try {
    if (await dataSource.showMigrations()) throw new Error("Run db:migrate before db:seed:dev.");
    const summary = new DevSeedSummary();
    await dataSource.transaction(async manager => {
      await seedSpecies(manager, summary);
      const services = await seedServices(manager, summary);
      if (passwordHash) await seedEmployees(manager, services, passwordHash, summary);
    });
    log(`Development data seeded in ${env.TYPEORM_DATABASE}. No email was sent.`);
    summary.lines().forEach(line => log(line));
    log(passwordHash
      ? "New accounts use SEED_DEV_PASSWORD; existing accounts keep their password."
      : "SEED_DEV_PASSWORD is not set: only the catalog was seeded. No accounts, employees or qualifications were created.");
  } finally {
    await dataSource.destroy();
  }
}
