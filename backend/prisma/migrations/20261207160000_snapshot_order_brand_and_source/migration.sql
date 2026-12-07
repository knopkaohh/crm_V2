-- Бренд заказа фиксируем отдельно от карточки клиента, чтобы новый заказ
-- с другим брендом не переписывал старые.
UPDATE "orders" AS o
SET "brand" = c."company"
FROM "clients" AS c
WHERE o."clientId" = c."id"
  AND (o."brand" IS NULL OR btrim(o."brand") = '')
  AND c."company" IS NOT NULL
  AND btrim(c."company") <> '';

UPDATE "orders" AS o
SET "organization" = c."organization"
FROM "clients" AS c
WHERE o."clientId" = c."id"
  AND (o."organization" IS NULL OR btrim(o."organization") = '')
  AND c."organization" IS NOT NULL
  AND btrim(c."organization") <> '';

-- В учёте заказов источник повторного заказа пишется одинаково.
UPDATE "orders"
SET "source" = 'Постоянный клиент'
WHERE "source" = 'Постоянные клиенты';

UPDATE "orders"
SET "notes" = replace("notes", 'Источник: Постоянные клиенты', 'Источник: Постоянный клиент')
WHERE "notes" LIKE '%Источник: Постоянные клиенты%';
