import { PrismaService } from "./prisma.service";
import { Test, TestingModule } from "@nestjs/testing";
import { execSync } from "child_process";
import * as fs from "fs";
import * as path from "path";

describe("Prisma Migrations", () => {
  const originalEnv = process.env;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [PrismaService],
    }).compile();

    void module.get<PrismaService>(PrismaService);
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("should have migrations directory", () => {
    const migrationsPath = path.join(process.cwd(), "prisma", "migrations");
    expect(fs.existsSync(migrationsPath)).toBe(true);
  });

  it("should have at least one migration file", () => {
    const migrationsPath = path.join(process.cwd(), "prisma", "migrations");
    const migrationDirs = fs.readdirSync(migrationsPath).filter((dir) => {
      const dirPath = path.join(migrationsPath, dir);
      return fs.statSync(dirPath).isDirectory() && dir !== "node_modules";
    });
    expect(migrationDirs.length).toBeGreaterThan(0);
  });

  it("should have migration.sql files in migration directories", () => {
    const migrationsPath = path.join(process.cwd(), "prisma", "migrations");
    const migrationDirs = fs.readdirSync(migrationsPath).filter((dir) => {
      const dirPath = path.join(migrationsPath, dir);
      return fs.statSync(dirPath).isDirectory() && dir !== "node_modules";
    });

    migrationDirs.forEach((dir) => {
      const migrationFile = path.join(migrationsPath, dir, "migration.sql");
      expect(fs.existsSync(migrationFile)).toBe(true);
    });
  });

  it("should have migration_lock.toml file", () => {
    const lockFile = path.join(
      process.cwd(),
      "prisma",
      "migrations",
      "migration_lock.toml",
    );
    expect(fs.existsSync(lockFile)).toBe(true);
  });

  it("should have valid SQL in migration files", () => {
    const migrationsPath = path.join(process.cwd(), "prisma", "migrations");
    const migrationDirs = fs.readdirSync(migrationsPath).filter((dir) => {
      const dirPath = path.join(migrationsPath, dir);
      return fs.statSync(dirPath).isDirectory() && dir !== "node_modules";
    });

    migrationDirs.forEach((dir) => {
      const migrationFile = path.join(migrationsPath, dir, "migration.sql");
      const sqlContent = fs.readFileSync(migrationFile, "utf-8");
      expect(sqlContent.length).toBeGreaterThan(0);
      expect(typeof sqlContent).toBe("string");
    });
  });

  it("o schema do Prisma é válido", () => {
    // `prisma validate` só lê o schema, sem reescrever o cliente gerado (ver "Suíte de testes" abaixo). A URL é
    // sintética: o validate exige a variável, mas não conecta.
    expect(() =>
      execSync("npx prisma validate --schema=./prisma/schema.prisma", {
        stdio: "pipe",
        cwd: process.cwd(),
        env: {
          ...process.env,
          DATABASE_URL:
            "postgresql://sintetico:sintetico@localhost:5432/sintetico",
        },
      }),
    ).not.toThrow();
  });
});

describe("Migration F02 (abuse)", () => {
  it("adds the abuse status and the bad streak counter", () => {
    const sql = fs.readFileSync(
      path.join(
        process.cwd(),
        "prisma",
        "migrations",
        "20261204000000_abuse_bad_streak",
        "migration.sql",
      ),
      "utf-8",
    );
    expect(sql).toContain(`ALTER TYPE "Status" ADD VALUE 'abuse'`);
    expect(sql).toContain(`ADD COLUMN "badStreak" INTEGER NOT NULL DEFAULT 0`);
  });

  it("declares abuse and badStreak in the schema", () => {
    const schema = fs.readFileSync(
      path.join(process.cwd(), "prisma", "schema.prisma"),
      "utf-8",
    );
    const statusEnum = /enum Status \{([^}]*)\}/.exec(schema)?.[1] ?? "";
    expect(statusEnum.split(/\s+/)).toContain("abuse");
    expect(schema).toMatch(/badStreak\s+Int\s+@default\(0\)/);
  });
});

describe("Migration F07 (turnos sem avanço)", () => {
  it("adds the no-progress turns counter without touching existing rows", () => {
    const sql = fs.readFileSync(
      path.join(
        process.cwd(),
        "prisma",
        "migrations",
        "20261208000000_abuse_no_progress_turns",
        "migration.sql",
      ),
      "utf-8",
    );
    expect(sql).toContain(
      `ALTER TABLE "conversations" ADD COLUMN "noProgressTurns" INTEGER NOT NULL DEFAULT 0`,
    );
    expect(sql).not.toMatch(/DROP|DELETE|UPDATE /i);
  });

  it("declares noProgressTurns in the schema", () => {
    const schema = fs.readFileSync(
      path.join(process.cwd(), "prisma", "schema.prisma"),
      "utf-8",
    );
    expect(schema).toMatch(/noProgressTurns\s+Int\s+@default\(0\)/);
  });
});

// O `prisma generate` apaga e recria node_modules/.prisma/client. Rodado no meio da suíte, outro worker do Jest que
// importe o cliente nesse instante falha com ENOENT em default.js (CI da main em 05/12).
const CHAMADA_DO_PRISMA_GENERATE =
  /\b(?:execSync|execFileSync|spawnSync|spawn|exec)\(\s*["'`][^"'`]*prisma\s+generate/;

function listarSuites(pasta: string): string[] {
  return fs.readdirSync(pasta, { withFileTypes: true }).flatMap((entrada) => {
    const caminho = path.join(pasta, entrada.name);
    if (entrada.isDirectory()) return listarSuites(caminho);
    return entrada.name.endsWith(".spec.ts") ? [caminho] : [];
  });
}

describe("Suíte de testes", () => {
  it("nenhuma suíte roda prisma generate, que reescreve o cliente usado pelos outros workers", () => {
    const suites = ["src", "test"].flatMap((pasta) =>
      listarSuites(path.join(process.cwd(), pasta)),
    );
    const comGenerate = suites
      .filter((suite) =>
        CHAMADA_DO_PRISMA_GENERATE.test(fs.readFileSync(suite, "utf-8")),
      )
      .map((suite) => path.relative(process.cwd(), suite));

    expect(suites.length).toBeGreaterThan(20);
    expect(comGenerate).toEqual([]);
  });
});
