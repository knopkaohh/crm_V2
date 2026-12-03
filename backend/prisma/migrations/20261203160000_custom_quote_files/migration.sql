-- AlterTable
ALTER TABLE "files" ADD COLUMN "customQuoteId" TEXT;

-- CreateIndex
CREATE INDEX "files_customQuoteId_idx" ON "files"("customQuoteId");

-- AddForeignKey
ALTER TABLE "files" ADD CONSTRAINT "files_customQuoteId_fkey" FOREIGN KEY ("customQuoteId") REFERENCES "custom_quotes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
