import { Body, Controller, Post } from "@nestjs/common";
import { IsString, IsNotEmpty } from "class-validator";
import { AuthService } from "./auth.service";

class LoginBody {
  @IsString()
  @IsNotEmpty()
  username!: string;
}

@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("login")
  async login(@Body() body: LoginBody) {
    return this.authService.login(body.username);
  }
}
