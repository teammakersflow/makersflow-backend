-- When the phone alert for an announcement was sent. Used so each announcement
-- (including ones scheduled for later) alerts exactly once.
ALTER TABLE "public"."announcements" ADD COLUMN "push_sent_at" TIMESTAMPTZ(6);

-- Existing announcements count as already alerted, so no old alerts go out.
UPDATE "public"."announcements" SET "push_sent_at" = now() WHERE "push_sent_at" IS NULL;
