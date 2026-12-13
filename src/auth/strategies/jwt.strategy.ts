import { jwtSecret } from '../jwt-secret';
import { Injectable } from "@nestjs/common";
import { PassportStrategy } from "@nestjs/passport";
import { ExtractJwt, Strategy } from "passport-jwt";
import { AuthService } from "../auth.service";

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(private readonly authService: AuthService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: jwtSecret(),
      algorithms: ["HS256"],
    });
  }

  /** sid must name an active session; iat is forwarded so tokens issued before the last password change are rejected. */
  async validate(payload: { sub?: unknown; iat?: unknown; sid?: unknown } | null) {
    return this.authService.validateJwtUser(payload?.sub, payload?.iat, payload?.sid);
  }
}
