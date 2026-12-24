-- Google Play billing for courses bought in the app.
-- PREPARED ONLY. Do not run without the owner's approval.
-- Run as the backend's database user (the user in DATABASE_URL), in one
-- transaction. Additive only: two new columns and one new table; no existing
-- data is changed except that every existing order gets payment_provider
-- 'razorpay', which is what they all are.

BEGIN;

-- Which Google Play product sells each course in the app (null = not sold in the app).
ALTER TABLE "public"."courses" ADD COLUMN IF NOT EXISTS "play_product_id" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "courses_play_product_id_key" ON "public"."courses"("play_product_id");

-- Who took the money for an order.
ALTER TABLE "public"."orders" ADD COLUMN IF NOT EXISTS "payment_provider" TEXT NOT NULL DEFAULT 'razorpay';

-- One row per Google Play purchase token.
CREATE TABLE IF NOT EXISTS "public"."play_purchases" (
    "id"              UUID           NOT NULL DEFAULT gen_random_uuid(),
    "purchase_token"  TEXT           NOT NULL,
    "product_id"      TEXT           NOT NULL,
    "google_order_id" TEXT,
    "user_id"         UUID           NOT NULL,
    "course_id"       BIGINT         NOT NULL,
    "order_id"        UUID,
    "status"          TEXT           NOT NULL DEFAULT 'pending',
    "acknowledged"    BOOLEAN        NOT NULL DEFAULT false,
    "is_test"         BOOLEAN        NOT NULL DEFAULT false,
    "price_micros"    BIGINT,
    "currency"        TEXT,
    "purchased_at"    TIMESTAMPTZ(6),
    "refunded_at"     TIMESTAMPTZ(6),
    "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "play_purchases_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "play_purchases_status_check" CHECK ("status" IN ('pending', 'purchased', 'cancelled', 'refunded')),
    CONSTRAINT "play_purchases_user_id_fkey" FOREIGN KEY ("user_id")
        REFERENCES "public"."users"("id") ON DELETE CASCADE ON UPDATE NO ACTION,
    CONSTRAINT "play_purchases_course_id_fkey" FOREIGN KEY ("course_id")
        REFERENCES "public"."courses"("id") ON DELETE RESTRICT ON UPDATE NO ACTION,
    CONSTRAINT "play_purchases_order_id_fkey" FOREIGN KEY ("order_id")
        REFERENCES "public"."orders"("id") ON DELETE SET NULL ON UPDATE NO ACTION
);
CREATE UNIQUE INDEX IF NOT EXISTS "play_purchases_purchase_token_key" ON "public"."play_purchases"("purchase_token");
CREATE UNIQUE INDEX IF NOT EXISTS "play_purchases_order_id_key" ON "public"."play_purchases"("order_id");
CREATE INDEX IF NOT EXISTS "idx_play_purchases_user" ON "public"."play_purchases"("user_id");
CREATE INDEX IF NOT EXISTS "idx_play_purchases_status" ON "public"."play_purchases"("status");

COMMIT;
