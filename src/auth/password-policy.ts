import { compare, getRounds, hash } from "bcrypt";
import { registerDecorator, ValidationOptions } from "class-validator";

/**
 * Single password policy of the API (registration, change, reset and first password through the welcome link).
 * GET /api/vetcare/auth/password-policy publishes exactly this object, so clients and validators share one source.
 *
 * bcrypt only uses the first 72 bytes of its input, so passwords longer than 72 UTF-8 bytes are rejected instead of
 * being silently truncated (no pre-hash: existing hashes stay verifiable as they are).
 */
export const PASSWORD_POLICY = {
  minLength: 12,
  maxLength: 72,
  maxBytes: 72,
  requireLowercase: true,
  requireUppercase: true,
  requireDigit: true,
  requireSymbol: false,
} as const;

export type PasswordPolicy = typeof PASSWORD_POLICY;

/** Unicode-aware character classes; a digit is 0-9 and a symbol is anything that is not a letter, digit or space. */
const LOWERCASE = /\p{Ll}/u;
const UPPERCASE = /\p{Lu}/u;
const DIGIT = /[0-9]/;
const SYMBOL = /[^\p{L}\p{N}\s]/u;

export const PASSWORD_POLICY_MESSAGE =
  `Password must have ${PASSWORD_POLICY.minLength} to ${PASSWORD_POLICY.maxLength} characters (at most ${PASSWORD_POLICY.maxBytes} bytes in UTF-8), ` +
  "with at least one lowercase letter, one uppercase letter and one digit";

/** True when the value satisfies PASSWORD_POLICY. Length counts Unicode code points. */
export function meetsPasswordPolicy(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const length = [...value].length;
  if (length < PASSWORD_POLICY.minLength || length > PASSWORD_POLICY.maxLength) return false;
  if (Buffer.byteLength(value, "utf8") > PASSWORD_POLICY.maxBytes) return false;
  if (PASSWORD_POLICY.requireLowercase && !LOWERCASE.test(value)) return false;
  if (PASSWORD_POLICY.requireUppercase && !UPPERCASE.test(value)) return false;
  if (PASSWORD_POLICY.requireDigit && !DIGIT.test(value)) return false;
  if (PASSWORD_POLICY.requireSymbol && !SYMBOL.test(value)) return false;
  return true;
}

/** class-validator decorator applying PASSWORD_POLICY (400 VALIDATION_ERROR through the global ValidationPipe). */
export function IsPasswordPolicy(options?: ValidationOptions): PropertyDecorator {
  return (target: object, propertyName: string | symbol) => registerDecorator({
    name: "isPasswordPolicy",
    target: target.constructor,
    propertyName: propertyName as string,
    options: { message: PASSWORD_POLICY_MESSAGE, ...options },
    validator: { validate: (value: unknown) => meetsPasswordPolicy(value) },
  });
}

/** bcrypt cost factor for every stored password hash. */
export const BCRYPT_COST = 12;

export function hashPassword(password: string): Promise<string> {
  return hash(password, BCRYPT_COST);
}

const dummyHashes = new Map<number, Promise<string>>();

function dummyHash(cost: number): Promise<string> {
  const cached = dummyHashes.get(cost);
  if (cached) return cached;
  const created = hash("vetcare-dummy-password-for-timing", cost);
  dummyHashes.set(cost, created);
  return created;
}

/**
 * Hashes stored before auth v2 use bcrypt cost 10, about four times faster than the cost-12 dummy of an unknown email.
 * Their comparison is padded with dummy comparisons until the bcrypt work (2^cost each) adds up to 2^BCRYPT_COST, so
 * the response time does not separate those accounts from unknown emails.
 */
async function padToCost(rounds: number): Promise<void> {
  let missing = 2 ** BCRYPT_COST - 2 ** rounds;
  for (let cost = BCRYPT_COST - 1; cost >= 4 && missing > 0; cost--) {
    if (missing < 2 ** cost) continue;
    await compare("", await dummyHash(cost));
    missing -= 2 ** cost;
  }
}

function roundsOf(passwordHash: string): number {
  try {
    return getRounds(passwordHash);
  } catch {
    return BCRYPT_COST;
  }
}

/** True for a stored bcrypt hash below BCRYPT_COST (accounts from before auth v2): re-hashed on the next sign-in. */
export function needsRehash(passwordHash: string | null | undefined): boolean {
  return !!passwordHash && roundsOf(passwordHash) < BCRYPT_COST;
}

/**
 * Constant-time bcrypt comparison. Without a stored hash (unknown email) a dummy hash of the same cost is compared,
 * so the response time does not reveal whether the account exists. Always resolves to false in that case.
 */
export async function verifyPassword(password: unknown, passwordHash: string | null | undefined): Promise<boolean> {
  const candidate = typeof password === "string" ? password : "";
  if (!passwordHash) {
    await compare(candidate, await dummyHash(BCRYPT_COST));
    return false;
  }
  const matches = await compare(candidate, passwordHash);
  const rounds = roundsOf(passwordHash);
  if (rounds < BCRYPT_COST) await padToCost(rounds);
  return matches;
}
