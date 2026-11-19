CREATE INDEX "images_question_id" ON "images" USING btree ("question_id");--> statement-breakpoint
CREATE INDEX "placement_answers_question_id" ON "placement_answers" USING btree ("question_id");--> statement-breakpoint
CREATE INDEX "placement_answers_answer_id" ON "placement_answers" USING btree ("answer_id");--> statement-breakpoint
CREATE INDEX "placements_question_id" ON "placements" USING btree ("question_id");