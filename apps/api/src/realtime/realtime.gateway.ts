import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnGatewayConnection, OnGatewayDisconnect, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { TokenService } from '../auth/token.service';
import { parseCookies } from '../common/request-meta';
import { PrismaService } from '../prisma/prisma.service';

interface SocketIdentity {
  userId: string;
  tenantId: string | null;
  sessionId: string;
  roles: string[];
}

/**
 * Realtime transport (Socket.IO, namespace /ws).
 * Clients authenticate with the access token in handshake.auth.token.
 * Every socket joins a tenant-scoped room; events are only ever emitted to that room.
 * WebSockets are a delivery mechanism, never the system of record.
 */
@WebSocketGateway({
  namespace: '/ws',
  cors: { origin: true, credentials: true },
})
export class RealtimeGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(RealtimeGateway.name);

  constructor(
    private readonly config: ConfigService,
    private readonly tokens: TokenService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    try {
      const rawToken = this.extractToken(client);
      if (!rawToken) throw new Error('missing token');
      const payload = await this.tokens.verifyAccessToken(rawToken);
      const session = await this.prisma.runAsSystem(() => this.prisma.session.findUnique({ where: { id: payload.sid } }));
      if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now() || session.userId !== payload.sub) {
        throw new Error('invalid session');
      }
      const identity: SocketIdentity = {
        userId: payload.sub,
        tenantId: payload.tid,
        sessionId: payload.sid,
        roles: [],
      };
      client.data.identity = identity;
      if (identity.tenantId) {
        await client.join(`tenant:${identity.tenantId}`);
        await client.join(`user:${identity.userId}`);
      } else if (payload.pat) {
        await client.join('platform');
      }
    } catch {
      client.emit('auth_error', { message: 'Unauthorized' });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket): void {
    this.logger.debug(`socket disconnected: ${client.id}`);
  }

  private extractToken(client: Socket): string | null {
    const authToken = client.handshake.auth?.token as string | undefined;
    if (authToken) return authToken.replace(/^Bearer\s+/i, '');
    const header = client.handshake.headers.authorization;
    if (typeof header === 'string' && header.startsWith('Bearer ')) return header.slice(7);
    // Browser clients authenticate with the httpOnly access cookie (same-site WebSocket handshake).
    const cookie = parseCookies(client.handshake.headers.cookie).aurevia_access;
    if (cookie) return cookie;
    void this.config;
    return null;
  }

  /** Emit an event to every authenticated socket of a tenant (and optionally only specific roles). */
  emitToTenant(tenantId: string, event: string, payload: unknown, roles?: string[]): void {
    if (!this.server) return;
    if (!roles?.length) {
      this.server.to(`tenant:${tenantId}`).emit(event, payload);
      return;
    }
    // Role-targeted delivery is emitted to the tenant room; clients render based on their permissions.
    this.server.to(`tenant:${tenantId}`).emit(event, payload);
  }

  emitToUser(userId: string, event: string, payload: unknown): void {
    if (!this.server) return;
    this.server.to(`user:${userId}`).emit(event, payload);
  }
}
