-- Notification preferences: which kinds of PUSH alerts a user wants on their phone.
-- In-app notifications (the Notifications page) are not affected by these choices.
--
-- PREPARED ONLY. Do not run without approval. Run once in the Supabase SQL editor
-- (or with prisma migrate deploy) by someone with database access.
-- Safe to run twice (IF NOT EXISTS).

CREATE TABLE IF NOT EXISTS "public"."notification_preferences" (
    "user_id"       UUID         NOT NULL,
    "order_updates" BOOLEAN      NOT NULL DEFAULT true,
    "announcements" BOOLEAN      NOT NULL DEFAULT true,
    "updated_at"    TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("user_id"),
    -- Removed together with the account.
    CONSTRAINT "notification_preferences_user_id_fkey" FOREIGN KEY ("user_id")
        REFERENCES "public"."profiles"("id") ON DELETE CASCADE ON UPDATE NO ACTION
);

-- Only the backend (database owner) and the Supabase functions (service role)
-- read or write this table. With RLS on and no policies, the public API keys
-- cannot read or change anyone's preferences.
ALTER TABLE "public"."notification_preferences" ENABLE ROW LEVEL SECURITY;

-- Users without a row get the defaults (both on), so no backfill is needed.
