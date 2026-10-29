import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { ValidationPipe } from "@nestjs/common";
import { existsSync } from "fs";
import { join } from "path";
import { AppModule } from "./app.module";
import { validateEnvironment } from "./core/env-validator";

async function bootstrap() {
  validateEnvironment();

  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  // Serve o frontend estatico na mesma origem quando a pasta existe (ex.: Vercel)
  const frontendDir = join(process.cwd(), "frontend");
  if (existsSync(frontendDir)) {
    app.useStaticAssets(frontendDir);
  }

  app.enableCors({
    origin: process.env.FRONTEND_URL || "http://localhost:3000",
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const port = process.env.PORT || 8000;
  await app.listen(port);

  console.log(`Application is running on: http://localhost:${port}`);
  console.log(
    `CORS enabled for: ${process.env.FRONTEND_URL || "http://localhost:3000"}`,
  );
}

bootstrap();
