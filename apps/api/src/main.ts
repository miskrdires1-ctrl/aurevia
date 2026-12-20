import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configureApp, setupOpenApi } from './bootstrap';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { cors: false, rawBody: true, bodyParser: false });
  const config = app.get(ConfigService);
  const logger = new Logger('Bootstrap');

  configureApp(app);
  setupOpenApi(app);

  const prefix = config.get<string>('API_PREFIX', 'api/v1');
  const port = config.get<number>('PORT', 4000);
  await app.listen(port, '0.0.0.0');
  logger.log(`AUREVIA API listening on http://localhost:${port}/${prefix}`);
  logger.log(`OpenAPI docs at http://localhost:${port}/api/docs`);
}

void bootstrap();
