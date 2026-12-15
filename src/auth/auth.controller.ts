import {
  ApiTags, ApiOperation, ApiBearerAuth, ApiUnauthorizedResponse, ApiResponse,
  ApiOkResponse, ApiNoContentResponse, ApiCookieAuth, ApiHeader, ApiAcceptedResponse,
} from "@nestjs/swagger";
import { Body, Controller, Get, HttpCode, HttpStatus, Post, Put, Req, Res, UseGuards } from "@nestjs/common";
import { AuthGuard } from "@nestjs/passport";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { AuthService, ClientContext, IssuedSession } from "./auth.service";
import { ChangePasswordDto } from "./dto/change-password.dto";
import { ForgotPasswordDto } from "./dto/forgot-password.dto";
import { ResetPasswordDto } from "./dto/reset-password.dto";
import { AuthSessionDto, AuthUserDto, LoginDto, PasswordPolicyDto } from "./dto/auth-session.dto";
import { ResponseMessage } from "src/app/core/decorators/response-message.decorator";
import { CurrentUser } from "src/app/core/decorators/current-user.decorator";
import { applicationError } from "src/app/core/exceptions/application-error";
import { ErrorMetadata } from "src/app/core/enums/error-metadata.enum";
import { ApiErrors } from "src/app/core/openapi/api-errors";
import { AuthMessages } from "./auth.messages";
import { CurrentUser as AuthenticatedUser } from "./types/current-user";
import { PASSWORD_POLICY } from "./password-policy";
import { clearRefreshCookie, readRefreshCookie, setRefreshCookie } from "./refresh-cookie";
import { CsrfGuard, CSRF_HEADER, CSRF_HEADER_VALUE } from "./guards/csrf.guard";
import { AuthRateLimit, AuthRateLimitGuard, withLoginAttempt } from "./guards/auth-rate-limit.guard";
import { JsonBodyOnly } from "src/app/core/guards/json-body/json-body.guard";
import {
  ApiCsrfForbidden, ApiTooManyRequestsWithRetryAfter, CLEAR_REFRESH_COOKIE_HEADER, REFRESH_COOKIE_SECURITY, SET_REFRESH_COOKIE_HEADER,
} from "./auth-openapi";

/** Per-IP limits of the public password recovery routes (ThrottlerGuard is applied only to these routes). */
export const PASSWORD_RECOVERY_THROTTLE_TTL_MS = 15 * 60 * 1000;
export const FORGOT_PASSWORD_LIMIT = 5;
export const RESET_PASSWORD_LIMIT = 10;

const csrfHeader = ApiHeader({ name: CSRF_HEADER, required: true, description: `Must be ${CSRF_HEADER_VALUE} (CSRF protection).`, schema: { type: "string", enum: [CSRF_HEADER_VALUE] } });

function clientContext(req: Request): ClientContext {
  return { userAgent: req.header("User-Agent") ?? null, ipAddress: req.ip ?? null };
}

/** Sets the refresh cookie and returns the public body. */
function respond(res: Response, session: IssuedSession): AuthSessionDto {
  setRefreshCookie(res, session.refreshToken, session.refreshExpiresAt);
  return session.body;
}

@Controller("auth")
@ApiTags("Authentication")
// Only JSON bodies (415 otherwise); refresh, logout and logout-all are sent without a body and stay accepted.
@JsonBodyOnly()
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @UseGuards(AuthRateLimitGuard)
  @AuthRateLimit("login")
  @Post("login")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Sign in", description: "Public. Returns the access token in the body and sets the refresh cookie. The 401 message is the same for an unknown email, a wrong password and an inactive account." })
  @ResponseMessage(AuthMessages.SIGNED_IN)
  @ApiOkResponse({ type: AuthSessionDto, description: "Signed in.", headers: SET_REFRESH_COOKIE_HEADER })
  @ApiErrors({ VALIDATION_ERROR: "email and password are required strings." })
  @ApiUnauthorizedResponse({ description: "Invalid email or password" })
  @ApiTooManyRequestsWithRetryAfter("Sign-in limit exceeded: attempts per IP or per IP + email, or failed sign-ins of the email from any IP, sign-ins in progress included (same answer for unknown emails).")
  async login(@Body() body: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthSessionDto> {
    return respond(res, await withLoginAttempt(body.email, res, recordFailure =>
      this.authService.login(body.email, body.password, clientContext(req), recordFailure)));
  }

  @UseGuards(CsrfGuard, AuthRateLimitGuard)
  @AuthRateLimit("refresh")
  @Post("refresh")
  @HttpCode(HttpStatus.OK)
  @ApiCookieAuth(REFRESH_COOKIE_SECURITY)
  @csrfHeader
  @ApiOperation({ summary: "Refresh the session", description: "Authenticated by the refresh cookie. Rotates the refresh token (new cookie) and returns a new access token. A rotated token presented again within the grace window returns the same successor; otherwise reuse revokes the whole session." })
  @ResponseMessage(AuthMessages.SESSION_REFRESHED)
  @ApiOkResponse({ type: AuthSessionDto, description: "Session refreshed.", headers: SET_REFRESH_COOKIE_HEADER })
  @ApiUnauthorizedResponse({ description: "Session is invalid or has expired (no cookie, unknown, expired, reused or revoked token, inactive account). Clears the cookie.", headers: CLEAR_REFRESH_COOKIE_HEADER })
  @ApiCsrfForbidden()
  @ApiTooManyRequestsWithRetryAfter("Refresh limit exceeded (per IP).")
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<AuthSessionDto> {
    const outcome = await this.authService.refresh(readRefreshCookie(req), clientContext(req));
    if (!outcome.ok) {
      if (outcome.clearCookie) clearRefreshCookie(res);
      throw applicationError(ErrorMetadata.UNAUTHORIZED, AuthMessages.INVALID_SESSION);
    }
    return respond(res, outcome.session);
  }

  @UseGuards(CsrfGuard)
  @Post("logout")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiCookieAuth(REFRESH_COOKIE_SECURITY)
  @csrfHeader
  @ApiOperation({ summary: "Sign out", description: "Revokes the session of the refresh cookie and clears it. Idempotent: 204 also without a cookie or with an invalid one." })
  @ApiNoContentResponse({ description: "Signed out.", headers: CLEAR_REFRESH_COOKIE_HEADER })
  @ApiCsrfForbidden()
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.authService.logout(readRefreshCookie(req));
    clearRefreshCookie(res);
  }

  @UseGuards(AuthGuard("jwt"))
  @Post("logout-all")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth("bearer")
  @ApiOperation({ summary: "Sign out everywhere", description: "Revokes every session of the account (all devices) and clears the refresh cookie." })
  @ApiNoContentResponse({ description: "All sessions revoked.", headers: CLEAR_REFRESH_COOKIE_HEADER })
  @ApiUnauthorizedResponse({ description: "Missing, invalid or expired access token, or revoked session." })
  async logoutAll(@CurrentUser() user: AuthenticatedUser, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.authService.logoutAll(user.id);
    clearRefreshCookie(res);
  }

  @UseGuards(AuthGuard("jwt"))
  @Get("me")
  @ApiOperation({ summary: "Get the authenticated user" })
  @ApiBearerAuth("bearer")
  @ResponseMessage(AuthMessages.PROFILE)
  @ApiOkResponse({ type: AuthUserDto, description: "Authenticated user." })
  @ApiUnauthorizedResponse({ description: "Missing, invalid or expired access token, or revoked session." })
  async getProfile(@CurrentUser() user: AuthenticatedUser): Promise<AuthUserDto> {
    return this.authService.getAuthUser(user.id);
  }

  @Get("password-policy")
  @ApiOperation({ summary: "Get the password policy", description: "Public. The same policy the server applies to registration, password change, reset and first password." })
  @ResponseMessage(AuthMessages.PASSWORD_POLICY)
  @ApiOkResponse({ type: PasswordPolicyDto, description: "Password policy." })
  getPasswordPolicy(): PasswordPolicyDto {
    return { ...PASSWORD_POLICY };
  }

  @UseGuards(AuthGuard("jwt"), AuthRateLimitGuard)
  @AuthRateLimit("change-password")
  @Post("change-password")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Change password", description: "Revokes every session of the account and returns a new one (new access token and refresh cookie). A wrong current password is 400 INVALID_VALUE, never 401." })
  @ApiBearerAuth("bearer")
  @ResponseMessage(AuthMessages.PASSWORD_CHANGED)
  @ApiOkResponse({ type: AuthSessionDto, description: "Password changed; new session.", headers: SET_REFRESH_COOKIE_HEADER })
  @ApiErrors({ VALIDATION_ERROR: "Missing fields or password policy.", INVALID_VALUE: "Wrong current password, confirmation mismatch, or new password equal to the current one." })
  @ApiUnauthorizedResponse({ description: "Missing, invalid or expired access token, or revoked session." })
  @ApiTooManyRequestsWithRetryAfter("Password change limit exceeded (per account).")
  async changePassword(
    @Body() dto: ChangePasswordDto,
    @CurrentUser() user: AuthenticatedUser,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthSessionDto> {
    return respond(res, await this.authService.changePassword(user.id, dto.oldPassword, dto.newPassword, dto.confirmNewPassword, clientContext(req)));
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: FORGOT_PASSWORD_LIMIT, ttl: PASSWORD_RECOVERY_THROTTLE_TTL_MS } })
  @Post("forgot-password")
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiAcceptedResponse({ description: "Request accepted; password recovery is processed in the background.", schema: { type: "object", nullable: true, example: null } })
  @ApiOperation({ summary: "Request password recovery", description: "Public operation with per-IP rate limiting. The generic response does not reveal whether the account exists; email delivery is asynchronous." })
  @ResponseMessage(AuthMessages.PASSWORD_RESET_REQUESTED)
  @ApiErrors({ VALIDATION_ERROR: "A valid email is required." })
  @ApiTooManyRequestsWithRetryAfter("Per-IP password recovery request limit exceeded.")
  async forgotPassword(@Body() forgotPassword: ForgotPasswordDto) {
    return await this.authService.forgotPassword(forgotPassword.email);
  }

  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: RESET_PASSWORD_LIMIT, ttl: PASSWORD_RECOVERY_THROTTLE_TTL_MS } })
  @Put("reset-password")
  @ApiResponse({ status: HttpStatus.OK, description: "Password set; every session of the account is revoked (sign in again). result is null.", schema: { type: "object", nullable: true, example: null } })
  @ApiOperation({ summary: "Reset password", description: "Public operation with per-IP rate limiting. Requires a valid single-use token (recovery email or the welcome email of accounts created by staff) and a new password meeting the policy." })
  @ResponseMessage(AuthMessages.PASSWORD_RESET)
  @ApiErrors({ VALIDATION_ERROR: "Malformed token or password policy.", INVALID_VALUE: "Invalid, expired or already used token, or confirmation mismatch." })
  @ApiTooManyRequestsWithRetryAfter("Per-IP password recovery attempt limit exceeded.")
  async resetPassword(@Body() resetPasswordDto: ResetPasswordDto) {
    return this.authService.resetPassword(
      resetPasswordDto.resetToken,
      resetPasswordDto.newPassword,
      resetPasswordDto.confirmNewPassword
    );
  }
}
