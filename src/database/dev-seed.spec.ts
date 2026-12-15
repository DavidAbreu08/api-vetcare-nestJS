import "src/force-utc";
import { compareSync } from "bcrypt";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { generateSlots } from "../app/availability/availability-policy";
import { CreateBreedDto } from "../app/breeds/dto/create-breed.dto";
import { BreedEntity } from "../app/breeds/entities/breed.entity";
import { CreateClinicServiceDto } from "../app/clinic-services/dto/clinic-service.dto";
import { ClinicServiceEntity } from "../app/clinic-services/entities/clinic-service.entity";
import { EmployeeServiceEntity } from "../app/clinic-services/entities/employee-service.entity";
import { validateSchedule, workingInstants, workingPeriods } from "../app/employee-schedules/employee-schedule-policy";
import { EmployeeScheduleEntity } from "../app/employee-schedules/entities/employee-schedule.entity";
import { CreateEmployeeUserDto } from "../app/employees/dto/create-employee.dto";
import { isBookableEmployee } from "../app/employees/employee-status";
import { EmployeeJobTitleEntity } from "../app/employees/entities/employee-job-title.entity";
import { EmployeeEntity } from "../app/employees/entities/employee.entity";
import { JobTitleEntity } from "../app/job-titles/entities/job-title.entity";
import { RoleEntity } from "../app/roles/entities/role.entity";
import { UserRoleEntity } from "../app/roles/entities/user-role.entity";
import { CreateSpeciesDto } from "../app/species/dto/create-species.dto";
import { SpeciesEntity } from "../app/species/entities/species.entity";
import { SystemSettingEntity } from "../app/system-settings/entities/system-setting.entity";
import { UsersEntity } from "../app/users/entities/users.entity";
import { assertDevSeedAllowed, DEV_EMPLOYEES, DEV_SERVICES, DEV_SPECIES, runDevSeed } from "./dev-seed";

const PASSWORD = "Desenvolvimento#1";
const EMPLOYEE_ROLE = "20000000-0000-4000-8000-000000000002";
const VETERINARIAN = "30000000-0000-4000-8000-000000000001";
const CATALOG_ENV = { NODE_ENV: "development", TYPEORM_HOST: "127.0.0.1", TYPEORM_DATABASE: "vetcare_dev", SEED_DEV_DATABASE: "vetcare_dev" };
const FULL_ENV = { ...CATALOG_ENV, SEED_DEV_PASSWORD: PASSWORD };
const MARTA = DEV_EMPLOYEES[0].email;
const TIAGO = DEV_EMPLOYEES[1].email;

type Row = Record<string, any>;

/** In-memory tables; generated ids are uppercase like SQL Server's uniqueidentifier, and text compares without case. */
function fakeDatabase() {
  const tables = new Map<unknown, Row[]>();
  let nextId = 0;
  const rows = (entity: unknown) => {
    if (!tables.has(entity)) tables.set(entity, []);
    return tables.get(entity)!;
  };
  const same = (a: unknown, b: unknown) => (typeof a === "string" && typeof b === "string" ? a.toLowerCase() === b.toLowerCase() : a === b);
  const matches = (where: Row) => (row: Row) => Object.entries(where).every(([key, value]) => same(row[key], value));
  const manager = {
    findOne: jest.fn(async (entity: unknown, { where }: any) => rows(entity).find(matches(where)) ?? null),
    find: jest.fn(async (entity: unknown, { where }: any) => rows(entity).filter(matches(where))),
    count: jest.fn(async (entity: unknown, { where }: any) => rows(entity).filter(matches(where)).length),
    create: jest.fn((entity: unknown, data: Row) => Object.defineProperty({ ...data }, "entity", { value: entity })),
    save: jest.fn(async (data: Row) => {
      const saved = { id: `ABCDEF00-0000-4000-8000-${String(++nextId).padStart(12, "0")}`, ...data };
      rows(data.entity).push(saved);
      return saved;
    }),
    insert: jest.fn(async (entity: unknown, data: Row | Row[]) => { rows(entity).push(...[data].flat()); }),
  };
  const dataSource = {
    initialize: jest.fn(async () => undefined),
    destroy: jest.fn(async () => undefined),
    showMigrations: jest.fn(async () => false),
    transaction: jest.fn(async (work: (m: unknown) => Promise<unknown>) => {
      const snapshot = [...tables].map(([entity, list]) => [entity, [...list]] as [unknown, Row[]]);
      try {
        return await work(manager);
      } catch (error) {
        tables.clear();
        for (const [entity, list] of snapshot) tables.set(entity, list);
        throw error;
      }
    }),
  };
  rows(SystemSettingEntity).push({ code: "EMPLOYEE_ROLE_ID", value: EMPLOYEE_ROLE }, { code: "VETERINARIAN_JOB_TITLE_ID", value: VETERINARIAN });
  rows(RoleEntity).push({ id: EMPLOYEE_ROLE, isActive: true });
  rows(JobTitleEntity).push({ id: VETERINARIAN, isActive: true });
  return { rows, manager, dataSource, snapshot: () => JSON.stringify([...tables.values()]) };
}

const EMPLOYEE_TABLES = [UsersEntity, UserRoleEntity, EmployeeEntity, EmployeeJobTitleEntity, EmployeeServiceEntity, EmployeeScheduleEntity];

describe("db:seed:dev", () => {
  let fake: ReturnType<typeof fakeDatabase>;
  let output: string[];
  const run = async (env: Record<string, string | undefined> = FULL_ENV) => {
    output = [];
    await runDevSeed(fake.dataSource as any, env, line => output.push(line));
  };

  beforeEach(() => { fake = fakeDatabase(); });

  describe("guards, checked before connecting", () => {
    it.each([
      ["NODE_ENV=production", { NODE_ENV: "production" }, /NODE_ENV=production/],
      ["NODE_ENV=production in another case and with spaces", { NODE_ENV: " Production " }, /NODE_ENV=production/],
      ["a remote host", { TYPEORM_HOST: "db.example.com" }, /TYPEORM_HOST must be localhost/],
      ["a host that only starts like loopback", { TYPEORM_HOST: "127.0.0.1.example.com" }, /TYPEORM_HOST must be localhost/],
      ["a private network host", { TYPEORM_HOST: "192.168.1.10" }, /TYPEORM_HOST must be localhost/],
      ["no host", { TYPEORM_HOST: undefined }, /TYPEORM_HOST must be localhost/],
      ["no opt-in", { SEED_DEV_DATABASE: undefined }, /set SEED_DEV_DATABASE/],
      ["an empty opt-in and database name", { SEED_DEV_DATABASE: "", TYPEORM_DATABASE: "" }, /set SEED_DEV_DATABASE/],
      ["an opt-in for another database", { SEED_DEV_DATABASE: "vetcare" }, /does not match TYPEORM_DATABASE/],
    ])("refuses %s, with and without a password", async (_label, change, message) => {
      for (const env of [CATALOG_ENV, FULL_ENV]) await expect(run({ ...env, ...change })).rejects.toThrow(message);
      expect(fake.dataSource.initialize).not.toHaveBeenCalled();
    });

    it.each(["localhost", "LOCALHOST", "127.0.0.1", "127.1.2.3", "::1", "localhost\\SQLEXPRESS"])("accepts the loopback host %s", host => {
      expect(() => assertDevSeedAllowed({ ...CATALOG_ENV, TYPEORM_HOST: host })).not.toThrow();
    });

    it("refuses an invalid SEED_DEV_PASSWORD without showing it", async () => {
      for (const password of ["short1A", "     "]) {
        const error = await run({ ...FULL_ENV, SEED_DEV_PASSWORD: password }).then(() => null, (e: Error) => e);
        expect(error?.message).toMatch(/^SEED_DEV_PASSWORD is not valid; no changes made\./);
        expect(error?.message).not.toContain(password);
      }
      expect(fake.dataSource.initialize).not.toHaveBeenCalled();
    });

    it("refuses pending migrations before writing, and closes the connection", async () => {
      fake.dataSource.showMigrations.mockResolvedValue(true);
      await expect(run()).rejects.toThrow("Run db:migrate before db:seed:dev.");
      expect(fake.dataSource.transaction).not.toHaveBeenCalled();
      expect(fake.dataSource.destroy).toHaveBeenCalledTimes(1);
    });
  });

  it("uses data accepted by the validation rules of the API", () => {
    const valid = (dto: new () => object, data: object) =>
      expect(validateSync(plainToInstance(dto, data), { whitelist: true, forbidNonWhitelisted: true })).toEqual([]);
    for (const { name, breeds } of DEV_SPECIES) {
      valid(CreateSpeciesDto, { name });
      for (const breed of breeds) valid(CreateBreedDto, { speciesId: VETERINARIAN, name: breed });
      expect(new Set(breeds).size).toBe(breeds.length);
    }
    for (const service of DEV_SERVICES) valid(CreateClinicServiceDto, service);
    for (const { name, email } of DEV_EMPLOYEES) {
      valid(CreateEmployeeUserDto, { name, email });
      expect(email).toMatch(/^[a-z.]+@example\.com$/);
    }
  });

  it.each([["unset", undefined], ["empty", ""]])("seeds the catalog only, and says so, when SEED_DEV_PASSWORD is %s", async (_label, password) => {
    await run({ ...CATALOG_ENV, SEED_DEV_PASSWORD: password });
    expect(fake.rows(SpeciesEntity).map(row => row.name)).toEqual(["Cão", "Gato", "Coelho", "Ave"]);
    expect(fake.rows(BreedEntity)).toHaveLength(24);
    expect(fake.rows(ClinicServiceEntity).map(row => [row.code, row.name, row.durationMinutes, row.isActive])).toEqual([
      ["CONSULTA_GERAL", "Consulta geral", 30, true], ["VACINACAO", "Vacinação", 15, true],
      ["CONSULTA_DE_SEGUIMENTO", "Consulta de seguimento", 20, true], ["DESPARASITACAO", "Desparasitação", 15, true],
      ["LIMPEZA_DENTARIA", "Limpeza dentária", 60, true],
    ]);
    for (const entity of EMPLOYEE_TABLES) expect(fake.rows(entity)).toHaveLength(0);
    expect(output).toEqual([
      "Development data seeded in vetcare_dev. No email was sent.",
      "Species: 4 created, 0 already existing", "Breeds: 24 created, 0 already existing", "Services: 5 created, 0 already existing",
      "SEED_DEV_PASSWORD is not set: only the catalog was seeded. No accounts, employees or qualifications were created.",
    ]);
  });

  describe("with a valid password", () => {
    it("creates two veterinarians that GET /availability can offer for every service", async () => {
      await run();
      expect(fake.dataSource.transaction).toHaveBeenCalledTimes(1);
      const users = fake.rows(UsersEntity);
      expect(users.map(row => row.email)).toEqual([MARTA, TIAGO]);
      for (const user of users) {
        expect(user.passwordHash).toMatch(/^\$2[aby]\$12\$/);
        expect(compareSync(PASSWORD, user.passwordHash)).toBe(true);
        expect(fake.rows(UserRoleEntity)).toContainEqual({ userId: user.id, roleId: EMPLOYEE_ROLE, assignedBy: null });
      }
      expect(fake.rows(EmployeeJobTitleEntity)).toEqual(fake.rows(EmployeeEntity).map(row => ({ employeeId: row.id, jobTitleId: VETERINARIAN })));

      // The rules AvailabilityService applies, on a Monday after the schedules start.
      const monday = "2999-01-07";
      const offered = new Set<string>();
      for (const employee of fake.rows(EmployeeEntity)) {
        const user = users.find(row => row.id === employee.userId);
        expect(isBookableEmployee({ ...employee, user } as EmployeeEntity, monday)).toBe(true);
        const schedule = fake.rows(EmployeeScheduleEntity).filter(row => row.employeeId === employee.id) as EmployeeScheduleEntity[];
        expect(() => validateSchedule(schedule)).not.toThrow();
        expect([...new Set(schedule.map(row => row.dayOfWeek))]).toEqual([1, 2, 3, 4, 5]);
        // Nothing is cut by the clinic hours (07:00-20:00).
        expect(workingPeriods(schedule, monday).reduce((total, period) => total + period.end - period.start, 0)).toBe(8 * 60);
        for (const { serviceId } of fake.rows(EmployeeServiceEntity).filter(row => row.employeeId === employee.id)) {
          const service = fake.rows(ClinicServiceEntity).find(row => row.id === serviceId)!;
          const options = { durationMinutes: service.durationMinutes, stepMinutes: 30, bufferMinutes: 0, now: new Date() };
          expect(generateSlots(workingInstants(schedule, monday), [], [], options).length).toBeGreaterThan(0);
          offered.add(service.code);
        }
      }
      expect([...offered].sort()).toEqual(DEV_SERVICES.map(service => service.code).sort());
      expect(output).toContain("Qualifications: 9 created, 0 already existing");
      expect(output.join("\n")).not.toContain(PASSWORD);
    });

    it("is idempotent: a second run, even with another password, writes nothing and lists what it skipped", async () => {
      await run();
      const before = fake.snapshot();
      fake.manager.save.mockClear();
      fake.manager.insert.mockClear();
      await run({ ...FULL_ENV, SEED_DEV_PASSWORD: "OutraPassword#2" });
      expect(fake.manager.save).not.toHaveBeenCalled();
      expect(fake.manager.insert).not.toHaveBeenCalled();
      expect(fake.snapshot()).toBe(before);
      expect(output).toContain("Species: 0 created, 4 already existing (skipped: Cão, Gato, Coelho, Ave)");
      expect(output).toContain(`Accounts: 0 created, 2 already existing (skipped: ${MARTA}, ${TIAGO})`);
    });

    it("adds the employees to a database that already has the catalog", async () => {
      await run(CATALOG_ENV);
      await run();
      expect(fake.rows(ClinicServiceEntity)).toHaveLength(5);
      expect(fake.rows(EmployeeServiceEntity)).toHaveLength(9);
    });

    it("leaves existing rows as they are: a same-name service, an inactive service, an account and its own schedule", async () => {
      const services = [
        { id: "V-1", code: "VACINA", name: "Vacinação", durationMinutes: 25, isActive: true },
        { id: "D-1", code: "DESPARASITACAO", name: "Antiga", durationMinutes: 10, isActive: false },
      ];
      const account = { id: "U-1", email: MARTA, name: "Outro nome", isActive: true, deletedAt: null, passwordHash: "kept" };
      const schedule = { employeeId: "E-1", dayOfWeek: 2, startTime: "08:00", endTime: "09:00", validFrom: "2020-01-01", validUntil: null };
      fake.rows(SpeciesEntity).push({ id: "S-1", name: "cão" });
      fake.rows(ClinicServiceEntity).push(...services.map(row => ({ ...row })));
      fake.rows(UsersEntity).push({ ...account });
      fake.rows(EmployeeEntity).push({ id: "E-1", userId: "U-1", terminationDate: null, isAvailableForBookings: false });
      fake.rows(EmployeeScheduleEntity).push({ ...schedule });
      await run();

      expect(fake.rows(SpeciesEntity)).toHaveLength(4);
      expect(fake.rows(BreedEntity).filter(row => row.speciesId === "S-1")).toHaveLength(10);
      expect(fake.rows(ClinicServiceEntity)).toHaveLength(5);
      expect(fake.rows(ClinicServiceEntity).slice(0, 2)).toEqual(services);
      expect(fake.rows(UsersEntity)[0]).toEqual(account);
      expect(fake.rows(EmployeeEntity)[0].isAvailableForBookings).toBe(false);
      expect(fake.rows(EmployeeScheduleEntity).filter(row => row.employeeId === "E-1")).toEqual([schedule]);
      // Qualified for the equivalent service, never for the inactive one.
      const qualifications = fake.rows(EmployeeServiceEntity).filter(row => row.employeeId === "E-1").map(row => row.serviceId);
      expect(qualifications).toHaveLength(4);
      expect(qualifications).toContain("V-1");
      expect(qualifications).not.toContain("D-1");
      expect(output).toEqual(expect.arrayContaining([
        "Services: 3 created, 2 already existing (skipped: VACINACAO as VACINA, DESPARASITACAO)",
        'Note: service "Vacinação" already exists with code VACINA; VACINACAO was not created.',
        "Note: service DESPARASITACAO is inactive and was not reactivated.",
        `Note: employee ${MARTA} is not available for bookings; that was left unchanged.`,
      ]));
    });

    it("neither reactivates nor completes a deleted or inactive account, or a terminated employee", async () => {
      fake.rows(UsersEntity).push(
        { id: "U-1", email: MARTA, isActive: true, deletedAt: new Date() },
        { id: "U-2", email: TIAGO, isActive: false, deletedAt: null },
      );
      await run();
      expect(fake.rows(UsersEntity)).toHaveLength(2);
      for (const entity of EMPLOYEE_TABLES.slice(1)) expect(fake.rows(entity)).toHaveLength(0);
      expect(output.filter(line => line.startsWith("Note:"))).toEqual([
        `Note: account ${MARTA} is deleted; it and its employee data were left unchanged.`,
        `Note: account ${TIAGO} is inactive; it and its employee data were left unchanged.`,
      ]);

      fake.rows(UsersEntity)[1].isActive = true;
      fake.rows(EmployeeEntity).push({ id: "E-2", userId: "U-2", terminationDate: "2000-01-01", isAvailableForBookings: false });
      await run();
      for (const entity of [UserRoleEntity, EmployeeJobTitleEntity, EmployeeServiceEntity, EmployeeScheduleEntity]) expect(fake.rows(entity)).toHaveLength(0);
      expect(output).toContain(`Note: employee ${TIAGO} is terminated; it was left unchanged.`);
    });

    it("rolls the catalog back too when the employees cannot be created, and closes the connection", async () => {
      fake.rows(JobTitleEntity)[0].isActive = false;
      await expect(run()).rejects.toThrow("VETERINARIAN_JOB_TITLE_ID does not reference an active row; no changes made.");
      for (const entity of [SpeciesEntity, BreedEntity, ClinicServiceEntity, ...EMPLOYEE_TABLES]) expect(fake.rows(entity)).toHaveLength(0);
      expect(fake.dataSource.destroy).toHaveBeenCalledTimes(1);
    });
  });
});
