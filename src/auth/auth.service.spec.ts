import { UnauthorizedException } from "@nestjs/common";
import { hashSync } from "bcrypt";
import { PersistenceService } from "src/app/core/persistence/persistence.service";
import { UsersBusinessService } from "src/app/users/users.business.service";
import { UsersService } from "src/app/users/users.service";
import { AuthService } from "./auth.service";
import { AuthMessages } from "./auth.messages";

describe("AuthService rejects inactive or deleted accounts", () => {
  let usersRepository: { findOne: jest.Mock }, sessions: { isSessionActive: jest.Mock }, auth: AuthService;

  beforeEach(() => {
    usersRepository = { findOne: jest.fn() };
    sessions = { isSessionActive: jest.fn(async () => true) };
    const business = new UsersBusinessService(new PersistenceService(), {} as any, usersRepository as any, {} as any, {} as any, {} as any, {} as any, {} as any);
    auth = new AuthService(new UsersService(business), {} as any, {} as any, {} as any, sessions as any, { manager: {} } as any, new PersistenceService());
  });

  it("rejects a token of an account deactivated after issue, on every request", async () => {
    usersRepository.findOne.mockResolvedValue({ id: "U-1", isActive: false });
    await expect(auth.validateJwtUser("U-1", undefined, "S-1")).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("rejects a token of a soft-deleted account (excluded by the repository)", async () => {
    usersRepository.findOne.mockResolvedValue(null);
    await expect(auth.validateJwtUser("U-1", undefined, "S-1")).rejects.toBeInstanceOf(UnauthorizedException);
    expect(usersRepository.findOne).toHaveBeenCalledWith({ where: { id: "U-1" } });
  });

  it("rejects a token without sid or whose session is no longer active, before loading the account", async () => {
    await expect(auth.validateJwtUser("U-1", undefined, undefined)).rejects.toBeInstanceOf(UnauthorizedException);
    sessions.isSessionActive.mockResolvedValue(false);
    await expect(auth.validateJwtUser("U-1", undefined, "S-1")).rejects.toBeInstanceOf(UnauthorizedException);
    expect(sessions.isSessionActive).toHaveBeenCalledWith(expect.anything(), "S-1", "U-1", expect.any(Date));
    expect(usersRepository.findOne).not.toHaveBeenCalled();
  });

  it("refuses sign-in for inactive and unknown accounts with the same generic message", async () => {
    usersRepository.findOne.mockResolvedValue({ id: "U-1", email: "user@example.com", isActive: false, passwordHash: hashSync("Secret#123456", 4) });
    const recordFailure = jest.fn();
    const inactive = auth.login(" User@Example.com ", "Secret#123456", { userAgent: null, ipAddress: null }, recordFailure);
    await expect(inactive).rejects.toThrow(new UnauthorizedException(AuthMessages.INVALID_CREDENTIALS));
    expect(usersRepository.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { email: "user@example.com" } }));
    usersRepository.findOne.mockResolvedValue(null);
    await expect(auth.login("user@example.com", "Secret#123456", { userAgent: null, ipAddress: null }, recordFailure))
      .rejects.toThrow(new UnauthorizedException(AuthMessages.INVALID_CREDENTIALS));
    expect(recordFailure).toHaveBeenCalledTimes(2);
  });
});
