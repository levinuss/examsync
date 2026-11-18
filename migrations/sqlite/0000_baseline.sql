CREATE TABLE `answers` (
	`id` text PRIMARY KEY NOT NULL,
	`question_id` text NOT NULL,
	`canonical_order` integer NOT NULL,
	FOREIGN KEY (`question_id`) REFERENCES `questions`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "answer_order_nonnegative" CHECK("answers"."canonical_order" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `answer_question_id` ON `answers` (`question_id`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `answer_order_unique` ON `answers` (`question_id`,`canonical_order`);--> statement-breakpoint
CREATE TABLE `cases` (
	`id` text PRIMARY KEY NOT NULL,
	`exam_id` text NOT NULL,
	FOREIGN KEY (`exam_id`) REFERENCES `exams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `case_exam_id` ON `cases` (`exam_id`,`id`);--> statement-breakpoint
CREATE TABLE `documents` (
	`exam_id` text PRIMARY KEY NOT NULL,
	`generation` text NOT NULL,
	`state` blob NOT NULL,
	`persisted_revision` integer DEFAULT 0 NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`exam_id`) REFERENCES `exams`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "document_revision_nonnegative" CHECK("documents"."persisted_revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE `exams` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`exam_at` text,
	`question_count` integer NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`edit_token_hash` text NOT NULL,
	`created_at` text NOT NULL,
	`deleted_at` text,
	CONSTRAINT "exam_count_positive" CHECK("exams"."question_count" > 0),
	CONSTRAINT "exam_revision_nonnegative" CHECK("exams"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE `images` (
	`id` text PRIMARY KEY NOT NULL,
	`question_id` text NOT NULL,
	`storage_key` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`position` integer NOT NULL,
	FOREIGN KEY (`question_id`) REFERENCES `questions`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "image_size_positive" CHECK("images"."size_bytes" > 0),
	CONSTRAINT "image_position_nonnegative" CHECK("images"."position" >= 0),
	CONSTRAINT "image_raster" CHECK("images"."mime_type" IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `images_storage_key_unique` ON `images` (`storage_key`);--> statement-breakpoint
CREATE TABLE `placement_answers` (
	`placement_id` text NOT NULL,
	`question_id` text NOT NULL,
	`answer_id` text NOT NULL,
	`position` integer NOT NULL,
	FOREIGN KEY (`placement_id`,`question_id`) REFERENCES `placements`(`id`,`question_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`question_id`,`answer_id`) REFERENCES `answers`(`question_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "placement_answer_nonnegative" CHECK("placement_answers"."position" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `placement_answer_unique` ON `placement_answers` (`placement_id`,`answer_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `placement_answer_position` ON `placement_answers` (`placement_id`,`position`);--> statement-breakpoint
CREATE TABLE `placements` (
	`id` text PRIMARY KEY NOT NULL,
	`exam_id` text NOT NULL,
	`version` text NOT NULL,
	`question_number` integer NOT NULL,
	`question_id` text NOT NULL,
	FOREIGN KEY (`exam_id`,`version`) REFERENCES `exam_versions`(`exam_id`,`version`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`exam_id`,`question_id`) REFERENCES `questions`(`exam_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "placement_number_positive" CHECK("placements"."question_number" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `placement_position` ON `placements` (`exam_id`,`version`,`question_number`);--> statement-breakpoint
CREATE UNIQUE INDEX `placement_question_id` ON `placements` (`id`,`question_id`);--> statement-breakpoint
CREATE TABLE `questions` (
	`id` text PRIMARY KEY NOT NULL,
	`exam_id` text NOT NULL,
	`type` text DEFAULT 'mc' NOT NULL,
	`correct_answer_id` text,
	`case_id` text,
	`needs_review` integer DEFAULT false NOT NULL,
	`is_invalid` integer DEFAULT false NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`exam_id`) REFERENCES `exams`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`exam_id`,`case_id`) REFERENCES `cases`(`exam_id`,`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`id`,`correct_answer_id`) REFERENCES `answers`(`question_id`,`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "question_type" CHECK("questions"."type" IN ('mc', 'card')),
	CONSTRAINT "question_revision_nonnegative" CHECK("questions"."revision" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `question_exam_id` ON `questions` (`exam_id`,`id`);--> statement-breakpoint
CREATE TABLE `snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`exam_id` text NOT NULL,
	`generation` text NOT NULL,
	`structure_json` text NOT NULL,
	`state` blob NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`exam_id`) REFERENCES `exams`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `exam_versions` (
	`exam_id` text NOT NULL,
	`version` text NOT NULL,
	FOREIGN KEY (`exam_id`) REFERENCES `exams`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "version_known" CHECK("exam_versions"."version" IN ('A', 'B', 'C', 'D', 'unversioned'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `version_position` ON `exam_versions` (`exam_id`,`version`);