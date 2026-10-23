import { Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { PrismaService } from "../prisma/prisma.service";
import type { UserRole } from "@shared/types";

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

  /** 简化登录：用 username 登录（后续加密码） */
  async login(username: string): Promise<{ token: string; user: { id: string; role: UserRole; name: string } }> {
    const user = await this.prisma.user.findUnique({ where: { username } });
    if (!user) throw new UnauthorizedException("用户不存在");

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

  validate(payload: JwtPayload) {
    return { userId: payload.sub, role: payload.role, name: payload.name };
  }
}
