import 'reflect-metadata';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp } from './bootstrap';

type NodeHandler = (req: IncomingMessage, res: ServerResponse) => void;

let handlerPromise: Promise<NodeHandler> | null = null;

async function createHandler(): Promise<NodeHandler> {
  const app = await NestFactory.create(AppModule, {
    cors: false,
    rawBody: true,
    bodyParser: false,
    logger: ['error', 'warn'],
  });
  configureApp(app);
  await app.init();
  return app.getHttpAdapter().getInstance() as NodeHandler;
}

/**
 * Serverless entry (Vercel): boots the Nest application once per warm function instance
 * without binding a port, then forwards every request to the Express instance.
 */
export async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!handlerPromise) {
    handlerPromise = createHandler().catch((err) => {
      handlerPromise = null;
      throw err;
    });
  }
  const expressHandler = await handlerPromise;
  expressHandler(req, res);
}
