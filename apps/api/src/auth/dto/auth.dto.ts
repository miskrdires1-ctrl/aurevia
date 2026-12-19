import { BusinessType } from '@prisma/client';
import { IsEmail, IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class RegisterBusinessDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  businessName: string;

  @IsOptional()
  @IsEnum(BusinessType)
  businessType?: BusinessType;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  ownerFirstName: string;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  ownerLastName: string;

  @IsEmail()
  @MaxLength(160)
  email: string;

  @IsString()
  @MinLength(10)
  @MaxLength(128)
  password: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  branchName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  planCode?: string;
}

export class LoginDto {
  @IsEmail()
  @MaxLength(160)
  email: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password: string;
}

export class RefreshTokenDto {
  @IsOptional()
  @IsString()
  @MaxLength(256)
  refreshToken?: string;
}
