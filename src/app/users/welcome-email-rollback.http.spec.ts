import "src/force-utc";
import { CanActivate, ExecutionContext, INestApplication, Logger, ValidationPipe } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { Test } from "@nestjs/testing";
import * as request from "supertest";
import { configureApiRouting } from "src/api-routing";
import { HttpResponseModule } from "src/app/core/http-response.module";
import { PersistenceService } from "src/app/core/persistence/persistence.service";
import { EmployeesBusinessService } from "src/app/employees/employees.business.service";
import { EmployeesController } from "src/app/employees/employees.controller";
import { EmployeesService } from "src/app/employees/employees.service";
import { EmployeeEntity } from "src/app/employees/entities/employee.entity";
import { EmployeeJobTitleEntity } from "src/app/employees/entities/employee-job-title.entity";
import { JobTitleEntity } from "src/app/job-titles/entities/job-title.entity";
import { UserRoleEntity } from "src/app/roles/entities/user-role.entity";
import { SystemSettingsService } from "src/app/system-settings/system-settings.service";
import { ResetTokenEntity } from "src/auth/entities/reset-token.entity";
import { EmailMessages } from "src/email/email.messages";
import { EmailService, WELCOME_EMAIL_DEADLINE_MS } from "src/email/email.service";
import { UsersEntity } from "./entities/users.entity";
import { UsersBusinessService } from "./users.business.service";
import { UsersController } from "./users.controller";
import { UsersService } from "./users.service";

const ROLES = {
  ADMIN_ROLE_ID: "20000000-0000-4000-8000-000000000001",
  EMPLOYEE_ROLE_ID: "20000000-0000-4000-8000-000000000002",
  CLIENT_ROLE_ID: "20000000-0000-4000-8000-000000000003",
};
const JOB_TITLE = "30000000-0000-4000-8000-000000000001";
const EXISTING_USER = "10000000-0000-4000-8000-000000000001";

type Row = Record<string, any>;

/** In-memory tables with the rollback semantics of a transaction (including a failing commit). */
function fakeDatabase() {
  const tables = new Map<unknown, Row[]>();
  const events: string[] = [];
  let nextId = 0;
  let failCommit = false;
  const rows = (entity: unknown) => {
    if (!tables.has(entity)) tables.set(entity, []);
    return tables.get(entity)!;
  };
  const idValues = (value: any) => (value?.type === "in" ? value.value as unknown[] : [value]);
  const matches = (row: Row, where: Row | Row[]) => [where].flat().some(clause =>
    Object.entries(clause).every(([key, value]) => idValues(value).includes(row[key])));
  const write = (entity: any, row: Row) => {
    events.push(`write ${entity.name}`);
    rows(entity).push({ ...row });
  };
  const manager = {
    findOne: jest.fn(async (entity: unknown, { where }: any) => rows(entity).find(row => matches(row, where)) ?? null),
    find: jest.fn(async (entity: unknown, { where }: any) => rows(entity).filter(row => matches(row, where))),
    count: jest.fn(async (entity: unknown, { where }: any) => rows(entity).filter(row => matches(row, where)).length),
    create: jest.fn((entity: unknown, data: Row) => Object.defineProperty({ ...data }, "entity", { value: entity })),
    save: jest.fn(async (data: Row) => {
      const id = `00000000-0000-4000-8000-${String(++nextId).padStart(12, "0")}`;
      const saved = { id, createdAt: new Date(), updatedAt: new Date(), ...data };
      write(data.entity, saved);
      return saved;
    }),
    insert: jest.fn(async (entity: unknown, data: Row | Row[]) => { for (const row of [data].flat()) write(entity, row); }),
    delete: jest.fn(async (entity: unknown, where: Row) => { tables.set(entity, rows(entity).filter(row => !matches(row, where))); }),
  };
  const transaction = jest.fn(async (work: (m: unknown) => Promise<unknown>) => {
    const snapshot = new Map([...tables].map(([entity, list]) => [entity, list.map(row => ({ ...row }))]));
    try {
      const result = await work(manager);
      if (failCommit) throw new Error("commit failed");
      events.push("commit");
      return result;
    } catch (error) {
      tables.clear();
      for (const [entity, list] of snapshot) tables.set(entity, list);
      events.push("rollback");
      throw error;
    }
  });
  return { rows, events, dataSource: { transaction }, failNextCommits: (value: boolean) => (failCommit = value) };
}

/** Accounts created by staff over HTTP with the real services: a welcome email that cannot be sent leaves nothing behind. */
describe("Welcome email failure rolls the account back", () => {
  const CREATED = [UsersEntity, UserRoleEntity, ResetTokenEntity, EmployeeEntity, EmployeeJobTitleEntity];
  let app: INestApplication;
  let fake: ReturnType<typeof fakeDatabase>;
  let sendMail: jest.SpyInstance;
  const counts = () => CREATED.map(entity => fake.rows(entity).length);
  const post = (path: string, body: object) => request(app.getHttpServer()).post(`/api/vetcare/${path}`).send(body);

  const employee = { user: { name: "Rita Sousa", email: "Rita@x.pt", nif: "123456789" }, jobTitleIds: [JOB_TITLE] };
  const client = { name: "Rui Costa", email: "Rui@x.pt", birthDate: "1990-05-20", phone: "912345678", nif: "123456789" };
  const cases: [string, object, number[], string][] = [
    ["employees", employee, [1, 1, 1, 1, 1], "rita@x.pt"],
    ["users/clients", client, [1, 1, 1, 0, 0], "rui@x.pt"],
  ];

  beforeEach(async () => {
    for (const level of ["log", "error"] as const) jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    fake = fakeDatabase();
    fake.rows(JobTitleEntity).push({ id: JOB_TITLE, code: "VETERINARIAN", name: "Veterinário", isActive: true });
    const settings = new SystemSettingsService({ loadAll: async () => Object.entries(ROLES).map(([code, value]) => ({ code, value })) } as any);
    const email = new EmailService();
    sendMail = jest.spyOn((email as any).transporter, "sendMail").mockImplementation(async () => { fake.events.push("email"); });
    const employeesRepository = { findOne: jest.fn(async ({ where }: any) => fake.rows(EmployeeEntity).find(row => row.id === where.id) ?? null) };
    const persistence = new PersistenceService();
    const users = new UsersService(new UsersBusinessService(persistence, fake.dataSource as any, {} as any, {} as any, email, settings, {} as any, {} as any));
    const employees = new EmployeesBusinessService(employeesRepository as any, fake.dataSource as any, persistence, users, settings, email);
    const administrator: CanActivate = {
      canActivate: (context: ExecutionContext) => {
        context.switchToHttp().getRequest().user = { id: "admin", roleIds: [ROLES.ADMIN_ROLE_ID], isAdmin: true };
        return true;
      },
    };
    const module = await Test.createTestingModule({
      imports: [HttpResponseModule],
      controllers: [UsersController, EmployeesController],
      providers: [
        PersistenceService,
        { provide: UsersService, useValue: users },
        { provide: EmployeesService, useValue: new EmployeesService(employees, {} as any) },
        { provide: SystemSettingsService, useValue: settings },
      ],
    }).overrideGuard(AuthGuard("jwt")).useValue(administrator).compile();
    app = module.createNestApplication();
    configureApiRouting(app);
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
  });

  afterEach(async () => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    await app?.close();
  });

  it.each(cases)("POST /%s answers 503, keeps nothing and can be repeated with the same data", async (path, body, created) => {
    sendMail.mockRejectedValueOnce(Object.assign(new Error("private SMTP detail"), { code: "ETIMEDOUT", number: 1205 }));
    const failed = await post(path, body).expect(503);
    expect(failed.body).toEqual({ status: 503, success: false, friendlyMessage: EmailMessages.WELCOME_FAILED, result: null, errorMetadata: "SERVICE_UNAVAILABLE" });
    // One attempt only: nothing sends the email again.
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(counts()).toEqual([0, 0, 0, 0, 0]);

    await post(path, body).expect(201);
    expect(sendMail).toHaveBeenCalledTimes(2);
    expect(counts()).toEqual(created);
    // A repeated request after a success is still a conflict, and sends nothing.
    await post(path, body).expect(409);
    expect(sendMail).toHaveBeenCalledTimes(2);
  });

  it.each(cases)("POST /%s sends the email after every write and right before the commit", async (path, body, _created, to) => {
    await post(path, body).expect(201);
    expect(fake.events.slice(-2)).toEqual(["email", "commit"]);
    expect(fake.events.slice(0, -2).every(event => event.startsWith("write "))).toBe(true);
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({ to }));
  });

  it.each(cases)("POST /%s keeps nothing when the commit fails after the send, and can be repeated", async (path, body, created) => {
    fake.failNextCommits(true);
    await post(path, body).expect(500);
    expect(counts()).toEqual([0, 0, 0, 0, 0]);
    fake.failNextCommits(false);
    await post(path, body).expect(201);
    expect(counts()).toEqual(created);
  });

  it("gives up on a send that does not finish within the deadline (503, nothing kept)", async () => {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask", "performance", "Date"] });
    sendMail.mockImplementationOnce(() => new Promise(() => undefined));
    const pending = post("users/clients", client).then(response => response);
    while (!sendMail.mock.calls.length) await new Promise(resolve => setImmediate(resolve));
    jest.advanceTimersByTime(WELCOME_EMAIL_DEADLINE_MS);
    expect((await pending).status).toBe(503);
    expect(counts()).toEqual([0, 0, 0, 0, 0]);
  });

  it("POST /employees with userId sends no email", async () => {
    fake.rows(UsersEntity).push({ id: EXISTING_USER, email: "ana@x.pt", isActive: true });
    sendMail.mockRejectedValue(new Error("not expected"));
    await post("employees", { userId: EXISTING_USER }).expect(201);
    expect(sendMail).not.toHaveBeenCalled();
    expect(fake.rows(EmployeeEntity)).toHaveLength(1);
  });
});
