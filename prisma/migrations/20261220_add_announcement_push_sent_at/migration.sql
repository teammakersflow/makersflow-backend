-- When the phone alert for an announcement was sent. Used so each announcement
-- (including ones scheduled for later) alerts exactly once.
ALTER TABLE "public"."announcements" ADD COLUMN "push_sent_at" TIMESTAMPTZ(6);

-- Announcements that are already live count as already alerted, so no old
-- alerts go out. Ones scheduled for later stay empty: the backend alerts them
-- when their time comes.
UPDATE "public"."announcements" SET "push_sent_at" = now()
WHERE "push_sent_at" IS NULL AND ("scheduled_at" IS NULL OR "scheduled_at" <= now());
