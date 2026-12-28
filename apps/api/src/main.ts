import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import {
  PrismaExceptionFilter,
  PrismaValidationFilter,
} from './common/filters/prisma-exception.filter';

async function bootstrap() {
  // rawBody required for Stripe webhook signature verification
  const app = await NestFactory.create(AppModule, { rawBody: true });

  const configService = app.get(ConfigService);
  const port = configService.get<number>('app.port', 3001);

  // Global validation pipe
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: true,
      transformOptions: {
        enableImplicitConversion: true,
      },
    }),
  );

  // Global exception filters for Prisma errors
  app.useGlobalFilters(
    new PrismaExceptionFilter(),
    new PrismaValidationFilter(),
  );

  // Every browser origin, including preview deployments, must be explicit.
  const corsConfig = configService.get<string>(
    'app.corsOrigin',
    'http://localhost:3000,http://127.0.0.1:3000',
  );
  const corsList = corsConfig.split(',').map((s) => s.trim()).filter(Boolean);
  const internalCors = {
    origin: (origin: string | undefined, cb: (error: Error | null, allowed?: boolean) => void) => {
      if (!origin) return cb(null, true);
      if (corsList.includes(origin)) return cb(null, true);
      return cb(new Error('CORS origin not allowed'));
    },
    credentials: true,
  };
  app.enableCors((req, cb) => {
    const path = req.url.split('?')[0];
    const publicStorefront =
      (req.method === 'GET' &&
        (path === '/api/v1/storefront/catalog' ||
          path === '/api/v1/storefront/settings' ||
          path.startsWith('/api/v1/storefront/checkout-sessions/'))) ||
      (req.method === 'POST' &&
        path === '/api/v1/storefront/checkout-sessions');
    if (publicStorefront) {
      return cb(null, {
        origin: '*',
        credentials: false,
        methods: ['GET', 'POST', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Accept'],
      });
    }
    return cb(null, internalCors);
  });

  // API prefix
  app.setGlobalPrefix('api/v1');

  // API documentation is only published in development.
  if (process.env.NODE_ENV !== 'production') {
  const swaggerConfig = new DocumentBuilder()
    .setTitle('Capillaris API')
    .setDescription('Capillaris Medical CRM - REST API')
    .setVersion('1.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('api/docs', app, document);
  }

  // Bind to 0.0.0.0 so the container is reachable from outside (Railway, etc.)
  await app.listen(port, '0.0.0.0');
  console.log(`Capillaris API running on port ${port}`);
  if (process.env.NODE_ENV !== 'production') console.log('Swagger docs at /api/docs');
}

bootstrap();
