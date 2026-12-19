import { BadRequestException, Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';

@Injectable()
export class PasswordService {
  async hash(password: string): Promise<string> {
    // OWASP-recommended argon2id parameters (19 MiB, t=2, p=1).
    return argon2.hash(password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
  }

  async verify(hash: string, password: string): Promise<boolean> {
    if (!hash || !password) return false;
    try {
      return await argon2.verify(hash, password);
    } catch {
      return false;
    }
  }

  assertPolicy(password: string): void {
    const problems: string[] = [];
    if (password.length < 10) problems.push('at least 10 characters');
    if (!/[a-z]/.test(password)) problems.push('a lowercase letter');
    if (!/[A-Z]/.test(password)) problems.push('an uppercase letter');
    if (!/[0-9]/.test(password)) problems.push('a digit');
    if (problems.length) {
      throw new BadRequestException(`Password must contain ${problems.join(', ')}.`);
    }
  }
}
