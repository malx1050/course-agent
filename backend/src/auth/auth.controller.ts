import { Body, Controller, Post } from "@nestjs/common";
import { IsString, IsNotEmpty, MaxLength } from "class-validator";
import { AuthService } from "./auth.service";

class LoginBody {
  @IsString()
  @IsNotEmpty()
  username!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(128)
  password!: string;
}

@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post("login")
  async login(@Body() body: LoginBody) {
    return this.authService.login(body.username, body.password);
  }
}
