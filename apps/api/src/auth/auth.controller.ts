import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthUser, AuthenticatedRequest, CurrentUser, Public } from '../common/auth.types';
import { REFRESH_COOKIE, ACCESS_COOKIE, clientIp, userAgent, parseCookies } from '../common/request-meta';
import { AuthService } from './auth.service';
import { LoginDto, RefreshTokenDto, RegisterBusinessDto } from './dto/auth.dto';

const ACCESS_COOKIE_MAX_AGE_MS = 15 * 60 * 1000;

// Per-IP limits for credential endpoints (overridable in tests).
const REGISTER_LIMIT = Number(process.env.THROTTLE_REGISTER_LIMIT ?? 5);
const LOGIN_LIMIT = Number(process.env.THROTTLE_LOGIN_LIMIT ?? 10);
const REFRESH_LIMIT = Number(process.env.THROTTLE_REFRESH_LIMIT ?? 60);

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly config: ConfigService,
  ) {}

  private cookieBase() {
    return {
      httpOnly: true,
      secure: this.config.get<boolean>('COOKIE_SECURE', false),
      sameSite: 'lax' as const,
      domain: this.config.get<string>('COOKIE_DOMAIN') || undefined,
      path: '/',
    };
  }

  private setAuthCookies(res: Response, tokens: { accessToken: string; refreshToken: string; refreshTokenExpiresAt: Date }): void {
    res.cookie(ACCESS_COOKIE, tokens.accessToken, { ...this.cookieBase(), maxAge: ACCESS_COOKIE_MAX_AGE_MS });
    res.cookie(REFRESH_COOKIE, tokens.refreshToken, { ...this.cookieBase(), maxAge: tokens.refreshTokenExpiresAt.getTime() - Date.now() });
  }

  private clearAuthCookies(res: Response): void {
    res.clearCookie(ACCESS_COOKIE, this.cookieBase());
    res.clearCookie(REFRESH_COOKIE, this.cookieBase());
  }

  private meta(req: Request) {
    return { ipAddress: clientIp(req), userAgent: userAgent(req) };
  }

  @Public()
  @Throttle({ default: { limit: REGISTER_LIMIT, ttl: 60_000 } })
  @Post('register-business')
  @ApiOperation({ summary: 'Register a new business (tenant) with its owner and default branch' })
  async registerBusiness(@Body() dto: RegisterBusinessDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.registerBusiness(dto, this.meta(req));
    this.setAuthCookies(res, result);
    return result;
  }

  @Public()
  @Throttle({ default: { limit: LOGIN_LIMIT, ttl: 60_000 } })
  @HttpCode(200)
  @Post('login')
  @ApiOperation({ summary: 'Sign in with email and password' })
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const result = await this.auth.login(dto.email, dto.password, this.meta(req));
    this.setAuthCookies(res, result);
    return result;
  }

  @Public()
  @Throttle({ default: { limit: REFRESH_LIMIT, ttl: 60_000 } })
  @HttpCode(200)
  @Post('refresh')
  @ApiOperation({ summary: 'Rotate the refresh token and obtain a fresh access token' })
  async refresh(
    @Body() dto: RefreshTokenDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const fromCookie = parseCookies(req.headers.cookie)[REFRESH_COOKIE];
    const raw = dto?.refreshToken || fromCookie;
    const result = await this.auth.refresh(raw ?? '', this.meta(req));
    this.setAuthCookies(res, result);
    return result;
  }

  @ApiBearerAuth()
  @HttpCode(200)
  @Post('logout')
  @ApiOperation({ summary: 'Revoke the current session' })
  async logout(
    @CurrentUser() user: AuthUser,
    @Body() dto: RefreshTokenDto,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const fromCookie = parseCookies(req.headers.cookie)[REFRESH_COOKIE];
    await this.auth.logout(user, dto?.refreshToken || fromCookie, this.meta(req));
    this.clearAuthCookies(res);
    return { success: true };
  }

  @ApiBearerAuth()
  @HttpCode(200)
  @Post('logout-all')
  @ApiOperation({ summary: 'Revoke every session of the current user' })
  async logoutAll(@CurrentUser() user: AuthUser, @Req() req: AuthenticatedRequest, @Res({ passthrough: true }) res: Response) {
    await this.auth.logoutAll(user, this.meta(req));
    this.clearAuthCookies(res);
    return { success: true };
  }

  @ApiBearerAuth()
  @Get('me')
  @ApiOperation({ summary: 'Current user, tenant, subscription, branches, roles and permissions' })
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user);
  }
}
