ALTER TABLE `exams` ADD `owner_hash` text;--> statement-breakpoint
ALTER TABLE `exams` ADD `frozen` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `snapshots` ADD `reason` text DEFAULT 'Sicherung' NOT NULL;