-- A pré-triagem passou a perguntar a idade em vez da data de nascimento.
ALTER TYPE "FunnelStep" RENAME VALUE 'collect_birth_date' TO 'collect_age';

ALTER TABLE "conversations" ADD COLUMN "age" INTEGER;

-- Conversas antigas: idade calculada a partir da data já coletada. A coluna
-- "birthDate" continua existindo (só não é mais preenchida) para não perder dados.
UPDATE "conversations"
SET "age" = DATE_PART('year', AGE(CURRENT_DATE, "birthDate"::date))::INTEGER
WHERE "birthDate" IS NOT NULL;
