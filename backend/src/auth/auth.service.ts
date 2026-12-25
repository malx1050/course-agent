import { Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { PrismaService } from "../prisma/prisma.service";
import type { UserRole } from "@shared/types";
import { verifyPassword } from "./password";

export interface JwtPayload {
  sub: string; // userId
  role: UserRole;
  name: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async login(username: string, password: string): Promise<{ token: string; user: { id: string; role: UserRole; name: string } }> {
    const user = await this.prisma.user.findUnique({ where: { username } });
    if (!user || !user.isActive || !verifyPassword(password, user.passwordHash)) {
      throw new UnauthorizedException("用户名或密码错误");
    }

    const payload: JwtPayload = {
      sub: user.id,
      role: user.role as UserRole,
      name: user.name,
    };
    const token = this.jwt.sign(payload);
    return {
      token,
      user: { id: user.id, role: payload.role, name: user.name },
    };
  }

  async validate(payload: JwtPayload) {
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || !user.isActive) throw new UnauthorizedException("账号已停用或不存在");
    return { userId: payload.sub, role: payload.role, name: payload.name };
  }
}
