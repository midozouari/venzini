import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  // SDD 5.6: every endpoint lives under /api/v1.
  app.setGlobalPrefix('api/v1');
  // PORT from the environment; a config service replaces this in P1-T2.
  await app.listen(Number(process.env.PORT ?? 3000));
}

void bootstrap();
