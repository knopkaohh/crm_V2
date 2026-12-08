-- Организация клиента и бренд/вид конкретного заказа (заказ или образец).

CREATE TYPE "OrderKind" AS ENUM ('ORDER', 'SAMPLE');

ALTER TABLE "clients" ADD COLUMN "organization" TEXT;

ALTER TABLE "orders" ADD COLUMN "kind" "OrderKind" NOT NULL DEFAULT 'ORDER';
ALTER TABLE "orders" ADD COLUMN "brand" TEXT;
ALTER TABLE "orders" ADD COLUMN "organization" TEXT;

CREATE INDEX "orders_kind_idx" ON "orders"("kind");
