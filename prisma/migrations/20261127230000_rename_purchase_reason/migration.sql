-- O funil passou a qualificar leads de financiamento imobiliário.
-- Só renomeia: os dados já gravados na coluna e na etapa são preservados.
ALTER TABLE "conversations" RENAME COLUMN "weightLossReason" TO "purchaseReason";

ALTER TYPE "FunnelStep" RENAME VALUE 'collect_weight_loss_reason' TO 'collect_purchase_reason';
