import type { Request } from 'express';

export const ACCESS_COOKIE = 'aurevia_access';
export const REFRESH_COOKIE = 'aurevia_refresh';
export const WEB_CLIENT_HEADER = 'x-requested-with';
export const WEB_CLIENT_VALUE = 'aurevia-web';

export function clientIp(req: Request): string | undefined {
  // Trust X-Forwarded-For only when running behind the configured reverse proxy; Express 'trust proxy' handles this.
  return (req.ip || req.socket?.remoteAddress || undefined)?.toString().slice(0, 64);
}

export function userAgent(req: Request): string | undefined {
  return (req.headers['user-agent'] || undefined)?.toString().slice(0, 500);
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}
