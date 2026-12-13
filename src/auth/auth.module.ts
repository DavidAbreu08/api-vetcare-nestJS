import { jwtSecret } from './jwt-secret';
import { Module } from "@nestjs/common";
import { AuthService } from "./auth.service";
import { AuthController } from "./auth.controller";
import { PassportModule } from "@nestjs/passport";
import { UsersModule } from "src/app/users/users.module";
import { ConfigModule } from "@nestjs/config";
import { JwtModule } from "@nestjs/jwt";
import { JwtStrategy } from "./strategies/jwt.strategy";
import { ScheduleModule } from "@nestjs/schedule";
import { EmailModule } from "src/email/email.module";
import { TypeOrmModule } from "@nestjs/typeorm";
import { ResetTokenEntity } from "src/auth/entities/reset-token.entity";
import { RefreshTokenEntity } from "./entities/refresh-token.entity";
import { ResetTokenEntityRepository } from "./repository/reset-token.repository";
import { RefreshTokenRepository } from "./repository/refresh-token.repository";
import { DataSource } from "typeorm";
import { ResetTokenService } from "./reset-token.service";
import { SessionCleanupService } from "./session-cleanup.service";

@Module({
  imports: [
    ConfigModule,
    ScheduleModule.forRoot(),
    UsersModule,
    PassportModule,
    EmailModule,
    // Access token lifetime is set per token from authConfig() (AUTH_ACCESS_TOKEN_TTL_SECONDS).
    JwtModule.registerAsync({
      useFactory: () => ({ secret: jwtSecret(), signOptions: { algorithm: "HS256" } }),
    }),
    // ThrottlerModule.forRoot (global) is registered in AppModule; ThrottlerGuard is used only on the recovery routes.
    TypeOrmModule.forFeature([ResetTokenEntity, RefreshTokenEntity]),
  ],
  providers: [
    AuthService,
    JwtStrategy,
    ResetTokenService,
    SessionCleanupService,
    RefreshTokenRepository,
    {
      provide: ResetTokenEntityRepository,
      useFactory: (dataSource: DataSource) =>
        new ResetTokenEntityRepository(dataSource),
      inject: [DataSource],
    },
  ],
  controllers: [AuthController],
})
export class AuthModule {}
