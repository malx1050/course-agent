import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import type { UserRole } from "@shared/types";

export interface CurrentUser {
  userId: string;
  role: UserRole;
  name: string;
}

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): CurrentUser => {
    const request = ctx.switchToHttp().getRequest();
    return request.user as CurrentUser;
  },
);
