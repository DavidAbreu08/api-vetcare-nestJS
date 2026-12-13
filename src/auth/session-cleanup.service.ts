import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { DataSource } from "typeorm";
import { RefreshTokenRepository } from "./repository/refresh-token.repository";
import { AuthMessages } from "./auth.messages";

/** Hourly deletion of refresh tokens whose session has expired (revoked rows are kept until then for reuse detection). */
@Injectable()
export class SessionCleanupService {
  private readonly logger = new Logger(SessionCleanupService.name);

  constructor(private readonly refreshTokens: RefreshTokenRepository, private readonly dataSource: DataSource) {}

  @Cron(CronExpression.EVERY_HOUR)
  async deleteExpiredSessions(): Promise<void> {
    try {
      const deleted = await this.refreshTokens.deleteExpired(this.dataSource.manager, new Date());
      this.logger.log(`${AuthMessages.SESSION_CLEANUP_DONE}: ${deleted}`);
    } catch {
      this.logger.error(AuthMessages.SESSION_CLEANUP_FAILED);
    }
  }
}
