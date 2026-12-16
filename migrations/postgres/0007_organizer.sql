ALTER TABLE "exams" ADD COLUMN "owner_hash" text;--> statement-breakpoint
ALTER TABLE "exams" ADD COLUMN "frozen" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "snapshots" ADD COLUMN "reason" text DEFAULT 'Sicherung' NOT NULL;