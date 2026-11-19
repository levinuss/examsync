CREATE INDEX `images_question_id` ON `images` (`question_id`);--> statement-breakpoint
CREATE INDEX `placement_answers_question_id` ON `placement_answers` (`question_id`);--> statement-breakpoint
CREATE INDEX `placement_answers_answer_id` ON `placement_answers` (`answer_id`);--> statement-breakpoint
CREATE INDEX `placements_question_id` ON `placements` (`question_id`);