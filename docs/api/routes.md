---
titulo: API routes
descricao: Internal inventory of registered routes with source links, access rules and route conventions.
cobre: [src/**/*.controller.ts, src/api-routing.ts]
visibilidade: interna
estado: verificado
verificado_em: ba326fd
---

# API routes


> Endpoint details (parameters, responses, errors) belong to the OpenAPI contract: [../public/openapi.json](../public/openapi.json), regenerated with `npm run docs:openapi` (also served at `/docs-json`). This inventory duplicates its path list and is kept as an internal source map (route -> controller line).

Inventory of the current HTTP controllers (102 operations). Paths below are the real registered routes; Swagger must describe these paths rather than infer singular/plural names.

All operations use the global `/api/vetcare` prefix from `src/api-routing.ts`. Controllers declare only their resource path. Swagger UI and its JSON document remain at `/docs` and `/docs-json`.

## Access and validation

- Public: POST /api/vetcare/auth/login (AuthRateLimitGuard), GET /api/vetcare/auth/password-policy, POST /api/vetcare/auth/forgot-password and PUT /api/vetcare/auth/reset-password (ThrottlerGuard), POST /api/vetcare/users (AuthRateLimitGuard), GET /api/vetcare/clinic/hours.
- Refresh cookie (`vc_rt`) + CsrfGuard: POST /api/vetcare/auth/refresh (also AuthRateLimitGuard) and POST /api/vetcare/auth/logout. Session model: [../public/index.md](../public/index.md#authentication-and-sessions).
- Other operations require JWT. Role restrictions come from @Roles; ownership, employee responsibility, clinical permissions and tutorship are additionally checked by domain services.
- All identifier path parameters use ParseUUIDPipe. GET /api/vetcare/employees/available/:date validates YYYY-MM-DD through dateKey in the business service.
- DELETE routes returning 204 have no response body. Animal deletion (no `@HttpCode`, Nest default), measurement deletion and tutorship removal return 200 with the envelope.

## Route inventory

| Method | Path | Source |
| --- | --- | --- |
| GET | `/api/vetcare/animal` | [src/app/animal/animal.controller.ts:24](../../src/app/animal/animal.controller.ts#L24) |
| POST | `/api/vetcare/animal` | [src/app/animal/animal.controller.ts:28](../../src/app/animal/animal.controller.ts#L28) |
| DELETE | `/api/vetcare/animal/:id` | [src/app/animal/animal.controller.ts:68](../../src/app/animal/animal.controller.ts#L68) |
| GET | `/api/vetcare/animal/:id` | [src/app/animal/animal.controller.ts:56](../../src/app/animal/animal.controller.ts#L56) |
| PATCH | `/api/vetcare/animal/:id` | [src/app/animal/animal.controller.ts:61](../../src/app/animal/animal.controller.ts#L61) |
| GET | `/api/vetcare/animal/:id/owners` | [src/app/animal-owners/animal-owners.controller.ts:23](../../src/app/animal-owners/animal-owners.controller.ts#L23) |
| POST | `/api/vetcare/animal/:id/owners` | [src/app/animal-owners/animal-owners.controller.ts:31](../../src/app/animal-owners/animal-owners.controller.ts#L31) |
| DELETE | `/api/vetcare/animal/:id/owners/:userId` | [src/app/animal-owners/animal-owners.controller.ts:42](../../src/app/animal-owners/animal-owners.controller.ts#L42) |
| POST | `/api/vetcare/animal/:id/transfer` | [src/app/animal-owners/animal-owners.controller.ts:57](../../src/app/animal-owners/animal-owners.controller.ts#L57) |
| GET | `/api/vetcare/animal/all` | [src/app/animal/animal.controller.ts:32](../../src/app/animal/animal.controller.ts#L32) |
| PUT | `/api/vetcare/animal/confirm/:id` | [src/app/animal/animal.controller.ts:48](../../src/app/animal/animal.controller.ts#L48) |
| GET | `/api/vetcare/animal/owner/:ownerId` | [src/app/animal/animal.controller.ts:37](../../src/app/animal/animal.controller.ts#L37) |
| GET | `/api/vetcare/animal-measurements` | [src/app/animal-measurements/measurement.controller.ts:22](../../src/app/animal-measurements/measurement.controller.ts#L22) |
| POST | `/api/vetcare/animal-measurements` | [src/app/animal-measurements/measurement.controller.ts:33](../../src/app/animal-measurements/measurement.controller.ts#L33) |
| DELETE | `/api/vetcare/animal-measurements/:id` | [src/app/animal-measurements/measurement.controller.ts:44](../../src/app/animal-measurements/measurement.controller.ts#L44) |
| GET | `/api/vetcare/animal-measurements/:id` | [src/app/animal-measurements/measurement.controller.ts:27](../../src/app/animal-measurements/measurement.controller.ts#L27) |
| PATCH | `/api/vetcare/animal-measurements/:id` | [src/app/animal-measurements/measurement.controller.ts:38](../../src/app/animal-measurements/measurement.controller.ts#L38) |
| POST | `/api/vetcare/auth/change-password` | [src/auth/auth.controller.ts:131](../../src/auth/auth.controller.ts#L131) |
| POST | `/api/vetcare/auth/forgot-password` | [src/auth/auth.controller.ts:151](../../src/auth/auth.controller.ts#L151) |
| POST | `/api/vetcare/auth/login` | [src/auth/auth.controller.ts:52](../../src/auth/auth.controller.ts#L52) |
| POST | `/api/vetcare/auth/logout` | [src/auth/auth.controller.ts:86](../../src/auth/auth.controller.ts#L86) |
| POST | `/api/vetcare/auth/logout-all` | [src/auth/auth.controller.ts:99](../../src/auth/auth.controller.ts#L99) |
| GET | `/api/vetcare/auth/me` | [src/auth/auth.controller.ts:111](../../src/auth/auth.controller.ts#L111) |
| GET | `/api/vetcare/auth/password-policy` | [src/auth/auth.controller.ts:121](../../src/auth/auth.controller.ts#L121) |
| POST | `/api/vetcare/auth/refresh` | [src/auth/auth.controller.ts:66](../../src/auth/auth.controller.ts#L66) |
| PUT | `/api/vetcare/auth/reset-password` | [src/auth/auth.controller.ts:164](../../src/auth/auth.controller.ts#L164) |
| GET | `/api/vetcare/availability` | [src/app/availability/availability.controller.ts:16](../../src/app/availability/availability.controller.ts#L16) |
| GET | `/api/vetcare/blocked-times` | [src/app/blocked-times/blocked-time.controller.ts:24](../../src/app/blocked-times/blocked-time.controller.ts#L24) |
| POST | `/api/vetcare/blocked-times` | [src/app/blocked-times/blocked-time.controller.ts:37](../../src/app/blocked-times/blocked-time.controller.ts#L37) |
| DELETE | `/api/vetcare/blocked-times/:id` | [src/app/blocked-times/blocked-time.controller.ts:50](../../src/app/blocked-times/blocked-time.controller.ts#L50) |
| GET | `/api/vetcare/blocked-times/:id` | [src/app/blocked-times/blocked-time.controller.ts:30](../../src/app/blocked-times/blocked-time.controller.ts#L30) |
| PATCH | `/api/vetcare/blocked-times/:id` | [src/app/blocked-times/blocked-time.controller.ts:43](../../src/app/blocked-times/blocked-time.controller.ts#L43) |
| GET | `/api/vetcare/breeds` | [src/app/breeds/breeds.controller.ts:17](../../src/app/breeds/breeds.controller.ts#L17) |
| POST | `/api/vetcare/breeds` | [src/app/breeds/breeds.controller.ts:26](../../src/app/breeds/breeds.controller.ts#L26) |
| DELETE | `/api/vetcare/breeds/:id` | [src/app/breeds/breeds.controller.ts:37](../../src/app/breeds/breeds.controller.ts#L37) |
| GET | `/api/vetcare/breeds/:id` | [src/app/breeds/breeds.controller.ts:21](../../src/app/breeds/breeds.controller.ts#L21) |
| PATCH | `/api/vetcare/breeds/:id` | [src/app/breeds/breeds.controller.ts:31](../../src/app/breeds/breeds.controller.ts#L31) |
| GET | `/api/vetcare/clinic/hours` | [src/app/reservation/clinic.controller.ts:8](../../src/app/reservation/clinic.controller.ts#L8) |
| GET | `/api/vetcare/clinical-visits` | [src/app/clinical-visits/clinical-visit.controller.ts:20](../../src/app/clinical-visits/clinical-visit.controller.ts#L20) |
| POST | `/api/vetcare/clinical-visits` | [src/app/clinical-visits/clinical-visit.controller.ts:31](../../src/app/clinical-visits/clinical-visit.controller.ts#L31) |
| GET | `/api/vetcare/clinical-visits/:id` | [src/app/clinical-visits/clinical-visit.controller.ts:25](../../src/app/clinical-visits/clinical-visit.controller.ts#L25) |
| PATCH | `/api/vetcare/clinical-visits/:id` | [src/app/clinical-visits/clinical-visit.controller.ts:36](../../src/app/clinical-visits/clinical-visit.controller.ts#L36) |
| POST | `/api/vetcare/clinical-visits/:id/complete` | [src/app/clinical-visits/clinical-visit.controller.ts:44](../../src/app/clinical-visits/clinical-visit.controller.ts#L44) |
| POST | `/api/vetcare/clinical-visits/:id/void` | [src/app/clinical-visits/clinical-visit.controller.ts:53](../../src/app/clinical-visits/clinical-visit.controller.ts#L53) |
| GET | `/api/vetcare/employees` | [src/app/employees/employees.controller.ts:21](../../src/app/employees/employees.controller.ts#L21) |
| POST | `/api/vetcare/employees` | [src/app/employees/employees.controller.ts:70](../../src/app/employees/employees.controller.ts#L70) |
| DELETE | `/api/vetcare/employees/:id` | [src/app/employees/employees.controller.ts:81](../../src/app/employees/employees.controller.ts#L81) |
| GET | `/api/vetcare/employees/:id` | [src/app/employees/employees.controller.ts:65](../../src/app/employees/employees.controller.ts#L65) |
| PATCH | `/api/vetcare/employees/:id` | [src/app/employees/employees.controller.ts:75](../../src/app/employees/employees.controller.ts#L75) |
| GET | `/api/vetcare/employees/:id/schedules` | [src/app/employees/employees.controller.ts:46](../../src/app/employees/employees.controller.ts#L46) |
| PUT | `/api/vetcare/employees/:id/schedules` | [src/app/employees/employees.controller.ts:52](../../src/app/employees/employees.controller.ts#L52) |
| GET | `/api/vetcare/employees/:id/services` | [src/app/employees/employees.controller.ts:39](../../src/app/employees/employees.controller.ts#L39) |
| PUT | `/api/vetcare/employees/:id/services` | [src/app/employees/employees.controller.ts:58](../../src/app/employees/employees.controller.ts#L58) |
| GET | `/api/vetcare/employees/available/:date` | [src/app/employees/employees.controller.ts:32](../../src/app/employees/employees.controller.ts#L32) |
| GET | `/api/vetcare/employees/me` | [src/app/employees/employees.controller.ts:27](../../src/app/employees/employees.controller.ts#L27) |
| GET | `/api/vetcare/job-titles` | [src/app/job-titles/job-titles.controller.ts:18](../../src/app/job-titles/job-titles.controller.ts#L18) |
| POST | `/api/vetcare/job-titles` | [src/app/job-titles/job-titles.controller.ts:27](../../src/app/job-titles/job-titles.controller.ts#L27) |
| DELETE | `/api/vetcare/job-titles/:id` | [src/app/job-titles/job-titles.controller.ts:38](../../src/app/job-titles/job-titles.controller.ts#L38) |
| GET | `/api/vetcare/job-titles/:id` | [src/app/job-titles/job-titles.controller.ts:22](../../src/app/job-titles/job-titles.controller.ts#L22) |
| PATCH | `/api/vetcare/job-titles/:id` | [src/app/job-titles/job-titles.controller.ts:32](../../src/app/job-titles/job-titles.controller.ts#L32) |
| GET | `/api/vetcare/measurement-types` | [src/app/measurement-types/measurement-type.controller.ts:18](../../src/app/measurement-types/measurement-type.controller.ts#L18) |
| POST | `/api/vetcare/measurement-types` | [src/app/measurement-types/measurement-type.controller.ts:27](../../src/app/measurement-types/measurement-type.controller.ts#L27) |
| DELETE | `/api/vetcare/measurement-types/:id` | [src/app/measurement-types/measurement-type.controller.ts:38](../../src/app/measurement-types/measurement-type.controller.ts#L38) |
| GET | `/api/vetcare/measurement-types/:id` | [src/app/measurement-types/measurement-type.controller.ts:22](../../src/app/measurement-types/measurement-type.controller.ts#L22) |
| PATCH | `/api/vetcare/measurement-types/:id` | [src/app/measurement-types/measurement-type.controller.ts:32](../../src/app/measurement-types/measurement-type.controller.ts#L32) |
| GET | `/api/vetcare/reservations` | [src/app/reservation/reservation.controller.ts:28](../../src/app/reservation/reservation.controller.ts#L28) |
| POST | `/api/vetcare/reservations` | [src/app/reservation/reservation.controller.ts:49](../../src/app/reservation/reservation.controller.ts#L49) |
| GET | `/api/vetcare/reservations/:id` | [src/app/reservation/reservation.controller.ts:34](../../src/app/reservation/reservation.controller.ts#L34) |
| POST | `/api/vetcare/reservations/:id/cancel` | [src/app/reservation/reservation.controller.ts:84](../../src/app/reservation/reservation.controller.ts#L84) |
| POST | `/api/vetcare/reservations/:id/confirm` | [src/app/reservation/reservation.controller.ts:64](../../src/app/reservation/reservation.controller.ts#L64) |
| PATCH | `/api/vetcare/reservations/:id/employee` | [src/app/reservation/reservation.controller.ts:55](../../src/app/reservation/reservation.controller.ts#L55) |
| GET | `/api/vetcare/reservations/:id/history` | [src/app/reservation/reservation.controller.ts:41](../../src/app/reservation/reservation.controller.ts#L41) |
| POST | `/api/vetcare/reservations/:id/no-show` | [src/app/reservation/reservation.controller.ts:94](../../src/app/reservation/reservation.controller.ts#L94) |
| POST | `/api/vetcare/reservations/:id/reschedule` | [src/app/reservation/reservation.controller.ts:74](../../src/app/reservation/reservation.controller.ts#L74) |
| GET | `/api/vetcare/roles` | [src/app/roles/roles.controller.ts:19](../../src/app/roles/roles.controller.ts#L19) |
| POST | `/api/vetcare/roles` | [src/app/roles/roles.controller.ts:30](../../src/app/roles/roles.controller.ts#L30) |
| DELETE | `/api/vetcare/roles/:id` | [src/app/roles/roles.controller.ts:41](../../src/app/roles/roles.controller.ts#L41) |
| GET | `/api/vetcare/roles/:id` | [src/app/roles/roles.controller.ts:24](../../src/app/roles/roles.controller.ts#L24) |
| PATCH | `/api/vetcare/roles/:id` | [src/app/roles/roles.controller.ts:35](../../src/app/roles/roles.controller.ts#L35) |
| GET | `/api/vetcare/services` | [src/app/clinic-services/clinic-services.controller.ts:20](../../src/app/clinic-services/clinic-services.controller.ts#L20) |
| POST | `/api/vetcare/services` | [src/app/clinic-services/clinic-services.controller.ts:35](../../src/app/clinic-services/clinic-services.controller.ts#L35) |
| DELETE | `/api/vetcare/services/:id` | [src/app/clinic-services/clinic-services.controller.ts:46](../../src/app/clinic-services/clinic-services.controller.ts#L46) |
| GET | `/api/vetcare/services/:id` | [src/app/clinic-services/clinic-services.controller.ts:30](../../src/app/clinic-services/clinic-services.controller.ts#L30) |
| PATCH | `/api/vetcare/services/:id` | [src/app/clinic-services/clinic-services.controller.ts:40](../../src/app/clinic-services/clinic-services.controller.ts#L40) |
| GET | `/api/vetcare/services/:id/employees` | [src/app/clinic-services/clinic-services.controller.ts:24](../../src/app/clinic-services/clinic-services.controller.ts#L24) |
| GET | `/api/vetcare/species` | [src/app/species/species.controller.ts:18](../../src/app/species/species.controller.ts#L18) |
| POST | `/api/vetcare/species` | [src/app/species/species.controller.ts:27](../../src/app/species/species.controller.ts#L27) |
| DELETE | `/api/vetcare/species/:id` | [src/app/species/species.controller.ts:38](../../src/app/species/species.controller.ts#L38) |
| GET | `/api/vetcare/species/:id` | [src/app/species/species.controller.ts:22](../../src/app/species/species.controller.ts#L22) |
| PATCH | `/api/vetcare/species/:id` | [src/app/species/species.controller.ts:32](../../src/app/species/species.controller.ts#L32) |
| GET | `/api/vetcare/system-settings` | [src/app/system-settings/system-settings.controller.ts:19](../../src/app/system-settings/system-settings.controller.ts#L19) |
| GET | `/api/vetcare/system-settings/:id` | [src/app/system-settings/system-settings.controller.ts:23](../../src/app/system-settings/system-settings.controller.ts#L23) |
| PATCH | `/api/vetcare/system-settings/:id` | [src/app/system-settings/system-settings.controller.ts:28](../../src/app/system-settings/system-settings.controller.ts#L28) |
| GET | `/api/vetcare/users` | [src/app/users/users.controller.ts:41](../../src/app/users/users.controller.ts#L41) |
| POST | `/api/vetcare/users` | [src/app/users/users.controller.ts:59](../../src/app/users/users.controller.ts#L59) |
| DELETE | `/api/vetcare/users/:id` | [src/app/users/users.controller.ts:131](../../src/app/users/users.controller.ts#L131) |
| GET | `/api/vetcare/users/:id` | [src/app/users/users.controller.ts:104](../../src/app/users/users.controller.ts#L104) |
| PATCH | `/api/vetcare/users/:id` | [src/app/users/users.controller.ts:114](../../src/app/users/users.controller.ts#L114) |
| GET | `/api/vetcare/users/:id/roles` | [src/app/users/users.controller.ts:83](../../src/app/users/users.controller.ts#L83) |
| PUT | `/api/vetcare/users/:id/roles` | [src/app/users/users.controller.ts:95](../../src/app/users/users.controller.ts#L95) |
| GET | `/api/vetcare/users/clients` | [src/app/users/users.controller.ts:50](../../src/app/users/users.controller.ts#L50) |
| POST | `/api/vetcare/users/clients` | [src/app/users/users.controller.ts:74](../../src/app/users/users.controller.ts#L74) |

## Route conventions

1. No duplicate method/path pairs were found. Static GET routes in users, employees and animals precede the generic /:id handler. Nested animal owners routes have additional segments and do not collide with AnimalController.
2. Canonical reservation routes are /api/vetcare/reservations (plural). Swagger grouping must use reservations. GET /api/vetcare/clinic/hours is public; DELETE /api/vetcare/animal/:id is administrator-only.
3. Animal creation uses POST /api/vetcare/animal and animal updates use PATCH /api/vetcare/animal/:id. Administrator-created client accounts use POST /api/vetcare/users/clients. Deprecated route aliases are not registered or advertised in OpenAPI.
4. Partial updates use PATCH for animals, users, employees, roles, job titles, services, species, breeds, measurement types, system settings and blocked times. Duplicate PUT /:id handlers and the previous blocked-time PUT /:id handler are not registered. PUT /users/:id/roles, PUT /employees/:id/services and PUT /employees/:id/schedules replace the whole assignment list or weekly schedule; confirmation and password-reset action routes also retain PUT.
5. Action statuses are explicit: login and password change return 200; asynchronous password recovery returns 202; primary tutor transfer returns 200. Resource creation remains 201. Reservation/clinical action controllers already use explicit 200. These explicit statuses replace the previous default 201 for these POST actions.
6. GET /api/vetcare/users/check-email was removed: it was public and revealed whether an email is registered. Registration (POST /api/vetcare/users) stays public; a duplicate email or NIF still returns 409 ALREADY_EXISTS.
7. GET /api/vetcare/employees/available/:date lists active, bookable employees who work on that clinic date (a period of their schedule, or the clinic hours when they have none, inside the clinic hours) and are not blocked for the whole day (clinic closures and individual blocks). It does not consider reservations and does not promise a free timeslot. GET /api/vetcare/availability returns indicative free slots of the service duration for each employee qualified for the service and bookable on the date: clinic closures, the employee's blocks and confirmed reservations (widened by the reservation buffer) are excluded, pending reservations do not occupy time, and confirmation re-checks the slot under locks.
8. DELETE /api/vetcare/animal/:id/owners/:userId accepts transferFutureReservations in query or JSON body; body wins. Prefer the query parameter in clients for DELETE portability while keeping body compatibility. Response 200: `{ movedReservationIds }` (`RemoveAnimalOwnerResponseDto`).
9. Reservation authorship: POST /api/vetcare/reservations always records the caller as `createdBy` (a `createdBy` body field is rejected with 400 by the whitelist validation). GET /api/vetcare/reservations accepts an optional `createdBy` (UUID) query filter that only narrows the caller's existing scope; non-administrators can only filter by their own id (another id returns an empty page). Reservation responses carry `createdBy` (administrators, or the caller's own id; null otherwise) and `createdBySelf`; the schema is `ReservationResponseDto` in OpenAPI.
10. Clinic services (Swagger tag "Services", module `src/app/clinic-services`, table `vc_services`): GET /api/vetcare/services and GET /services/:id for every authenticated user (non-administrators only see active services; inactive ones are 404 for them; administrators may filter with `?isActive=true|false`), POST/PATCH/DELETE for administrators (code immutable, 409; DELETE returns 204 and is refused with 409 when the service is referenced by any reservation or qualification: deactivate it instead). GET /services/:id/employees (ADMIN, EMPLOYEE) lists the qualified employees bookable today (available profile, active account, not terminated); schedules and occupied time are not considered. The literal `:id/employees` route is declared before `:id`. GET /employees/:id/services (ADMIN or the employee itself) and PUT /employees/:id/services `{ serviceIds }` (ADMIN, full replacement) manage qualifications. Service ids in a body follow one rule (POST /reservations and PUT /employees/:id/services): `serviceId` absent from the body or not a UUID → 400 (DTO validation); a UUID with no matching service → 404; inactive and newly referenced → 409 `CONFLICT` (internal code `SERVICE_INACTIVE`, not exposed in the body) (on POST /reservations non-administrators get 404 for an inactive service, which is not revealed to them); PUT /employees/:id/services returns 409 "Qualifications changed; reload and retry" when the qualifications changed concurrently. POST /reservations requires `serviceId`; `endAt` is optional (computed from the service duration; only administrators may send a different value); POST /reservations/:id/reschedule accepts an optional `endAt` (default: the reservation's current duration). Reservation responses carry `serviceId` and `service { id, code, name, durationMinutes }` (always present; null for legacy reservations).

## Regression checks

- Boot controllers with stub services and real Nest routing/ValidationPipe, without a database.
- Verify static routes are dispatched before UUID handlers, nested owners routes reach the correct controller, invalid UUIDs return 400, and unknown routes return 404.
- Verify actual public routes omit bearer security in OpenAPI, protected operations advertise bearer security, and removed aliases and duplicate PUT handlers are absent from both routing and OpenAPI.
- Verify explicit action statuses, 201 creation, and body-free 204 deletion.

## Explicit action statuses

| Operation | HTTP status |
| --- | --- |
| POST /api/vetcare/auth/login | 200 |
| POST /api/vetcare/auth/refresh | 200 |
| POST /api/vetcare/auth/logout | 204 |
| POST /api/vetcare/auth/logout-all | 204 |
| POST /api/vetcare/auth/change-password | 200 |
| POST /api/vetcare/auth/forgot-password | 202 |
| PUT /api/vetcare/auth/reset-password | 200 |
| POST /api/vetcare/animal/:id/transfer | 200 |
| POST /api/vetcare/users/clients | 201 |

The API base URL is `/api/vetcare`. No aliases for the old `/api` prefix, deprecated animal/client creation routes or duplicate PUT partial-update handlers are registered. The frontend must use the canonical routes in the inventory. The action statuses above are explicit rather than the implicit POST default of 201.
