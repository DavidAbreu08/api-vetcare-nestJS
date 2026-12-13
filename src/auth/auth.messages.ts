export const AuthMessages = {
  /** Single answer for unknown email, wrong password and inactive account (does not reveal whether the email exists). */
  INVALID_CREDENTIALS: "Invalid email or password",
  /** Single answer for a missing, invalid, expired, reused or revoked session. */
  INVALID_SESSION: "Session is invalid or has expired",
  SIGNED_IN: "Signed in successfully",
  SESSION_REFRESHED: "Session refreshed",
  PROFILE: "Authenticated profile",
  PASSWORD_POLICY: "Password policy",
  INVALID_OLD_PASSWORD: "Current password is incorrect",
  PASSWORD_CONFIRMATION_MISMATCH: "New Password and Confirm New Password must be the same!",
  PASSWORD_UNCHANGED: "The new password must be different from the current password",
  PASSWORD_CHANGED: "Password changed successfully!",
  PASSWORD_RESET_REQUESTED: "If this user exists, they will receive an email!",
  /** Single answer for unknown, expired, already used tokens and for accounts that cannot be reset. */
  INVALID_RESET_TOKEN: "Invalid, expired or already used reset token",
  INVALID_RESET_TOKEN_FORMAT: "resetToken must be 64 lowercase hexadecimal characters",
  PASSWORD_RESET: "Password reset successfully!",
  TOO_MANY_REQUESTS: "Too many requests. Try again later.",
  CSRF_HEADER_REQUIRED: "The X-Requested-With: XMLHttpRequest header is required",
  ORIGIN_NOT_ALLOWED: "Origin not allowed",
  /** Logged without the email address or the token. */
  PASSWORD_RESET_FAILED: "Password reset request could not be processed",
  RESET_EMAIL_FAILED: "Password reset email could not be sent",
  SESSION_CLEANUP_DONE: "Expired refresh tokens cleaned up",
  SESSION_CLEANUP_FAILED: "Refresh token cleanup failed",
} as const;
