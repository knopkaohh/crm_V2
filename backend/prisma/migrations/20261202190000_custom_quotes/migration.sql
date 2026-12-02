-- CreateEnum
CREATE TYPE "CustomQuoteStatus" AS ENUM ('NEW', 'IN_CALCULATION', 'DONE', 'REJECTED');

-- CreateTable
CREATE TABLE "custom_quotes" (
    "id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "CustomQuoteStatus" NOT NULL DEFAULT 'NEW',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "custom_quotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "custom_quote_items" (
    "id" TEXT NOT NULL,
    "quoteId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "specification" TEXT NOT NULL,
    "price" DECIMAL(12,2),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "custom_quote_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "custom_quotes_number_key" ON "custom_quotes"("number");

-- CreateIndex
CREATE INDEX "custom_quotes_status_idx" ON "custom_quotes"("status");

-- CreateIndex
CREATE INDEX "custom_quotes_createdById_idx" ON "custom_quotes"("createdById");

-- CreateIndex
CREATE INDEX "custom_quotes_createdAt_idx" ON "custom_quotes"("createdAt");

-- CreateIndex
CREATE INDEX "custom_quote_items_quoteId_idx" ON "custom_quote_items"("quoteId");

-- AddForeignKey
ALTER TABLE "custom_quotes" ADD CONSTRAINT "custom_quotes_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "custom_quote_items" ADD CONSTRAINT "custom_quote_items_quoteId_fkey" FOREIGN KEY ("quoteId") REFERENCES "custom_quotes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
