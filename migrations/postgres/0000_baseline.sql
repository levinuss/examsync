CREATE TABLE "answers" (
	"id" text PRIMARY KEY NOT NULL,
	"question_id" text NOT NULL,
	"canonical_order" integer NOT NULL,
	CONSTRAINT "answer_question_id" UNIQUE("question_id","id"),
	CONSTRAINT "answer_order_unique" UNIQUE("question_id","canonical_order"),
	CONSTRAINT "answer_order_nonnegative" CHECK ("answers"."canonical_order" >= 0)
);
--> statement-breakpoint
CREATE TABLE "cases" (
	"id" text PRIMARY KEY NOT NULL,
	"exam_id" text NOT NULL,
	CONSTRAINT "case_exam_id" UNIQUE("exam_id","id")
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"exam_id" text PRIMARY KEY NOT NULL,
	"generation" text NOT NULL,
	"state" "bytea" NOT NULL,
	"persisted_revision" integer DEFAULT 0 NOT NULL,
	"updated_at" text NOT NULL,
	CONSTRAINT "document_revision_nonnegative" CHECK ("documents"."persisted_revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "exams" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"exam_at" text,
	"question_count" integer NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"edit_token_hash" text NOT NULL,
	"created_at" text NOT NULL,
	"deleted_at" text,
	CONSTRAINT "exam_count_positive" CHECK ("exams"."question_count" > 0),
	CONSTRAINT "exam_revision_nonnegative" CHECK ("exams"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "images" (
	"id" text PRIMARY KEY NOT NULL,
	"question_id" text NOT NULL,
	"storage_key" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "images_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "image_size_positive" CHECK ("images"."size_bytes" > 0),
	CONSTRAINT "image_position_nonnegative" CHECK ("images"."position" >= 0),
	CONSTRAINT "image_raster" CHECK ("images"."mime_type" IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp'))
);
--> statement-breakpoint
CREATE TABLE "placement_answers" (
	"placement_id" text NOT NULL,
	"question_id" text NOT NULL,
	"answer_id" text NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "placement_answer_unique" UNIQUE("placement_id","answer_id"),
	CONSTRAINT "placement_answer_position" UNIQUE("placement_id","position"),
	CONSTRAINT "placement_answer_nonnegative" CHECK ("placement_answers"."position" >= 0)
);
--> statement-breakpoint
CREATE TABLE "placements" (
	"id" text PRIMARY KEY NOT NULL,
	"exam_id" text NOT NULL,
	"version" text NOT NULL,
	"question_number" integer NOT NULL,
	"question_id" text NOT NULL,
	CONSTRAINT "placement_position" UNIQUE("exam_id","version","question_number"),
	CONSTRAINT "placement_question_id" UNIQUE("id","question_id"),
	CONSTRAINT "placement_number_positive" CHECK ("placements"."question_number" > 0)
);
--> statement-breakpoint
CREATE TABLE "questions" (
	"id" text PRIMARY KEY NOT NULL,
	"exam_id" text NOT NULL,
	"type" text DEFAULT 'mc' NOT NULL,
	"correct_answer_id" text,
	"case_id" text,
	"needs_review" boolean DEFAULT false NOT NULL,
	"is_invalid" boolean DEFAULT false NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"deleted_at" text,
	CONSTRAINT "question_exam_id" UNIQUE("exam_id","id"),
	CONSTRAINT "question_type" CHECK ("questions"."type" IN ('mc', 'card')),
	CONSTRAINT "question_revision_nonnegative" CHECK ("questions"."revision" >= 0)
);
--> statement-breakpoint
CREATE TABLE "snapshots" (
	"id" text PRIMARY KEY NOT NULL,
	"exam_id" text NOT NULL,
	"generation" text NOT NULL,
	"structure_json" text NOT NULL,
	"state" "bytea" NOT NULL,
	"created_at" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exam_versions" (
	"exam_id" text NOT NULL,
	"version" text NOT NULL,
	CONSTRAINT "version_position" UNIQUE("exam_id","version"),
	CONSTRAINT "version_known" CHECK ("exam_versions"."version" IN ('A', 'B', 'C', 'D', 'unversioned'))
);
--> statement-breakpoint
ALTER TABLE "answers" ADD CONSTRAINT "answers_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cases" ADD CONSTRAINT "cases_exam_id_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "public"."exams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_exam_id_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "public"."exams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "images" ADD CONSTRAINT "images_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "placement_answers" ADD CONSTRAINT "placement_answers_placement_id_question_id_placements_id_question_id_fk" FOREIGN KEY ("placement_id","question_id") REFERENCES "public"."placements"("id","question_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "placement_answers" ADD CONSTRAINT "placement_answers_question_id_answer_id_answers_question_id_id_fk" FOREIGN KEY ("question_id","answer_id") REFERENCES "public"."answers"("question_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "placements" ADD CONSTRAINT "placements_exam_id_version_exam_versions_exam_id_version_fk" FOREIGN KEY ("exam_id","version") REFERENCES "public"."exam_versions"("exam_id","version") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "placements" ADD CONSTRAINT "placements_exam_id_question_id_questions_exam_id_id_fk" FOREIGN KEY ("exam_id","question_id") REFERENCES "public"."questions"("exam_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "questions" ADD CONSTRAINT "questions_exam_id_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "public"."exams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "questions" ADD CONSTRAINT "questions_exam_id_case_id_cases_exam_id_id_fk" FOREIGN KEY ("exam_id","case_id") REFERENCES "public"."cases"("exam_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "questions" ADD CONSTRAINT "questions_id_correct_answer_id_answers_question_id_id_fk" FOREIGN KEY ("id","correct_answer_id") REFERENCES "public"."answers"("question_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "snapshots" ADD CONSTRAINT "snapshots_exam_id_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "public"."exams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_versions" ADD CONSTRAINT "exam_versions_exam_id_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "public"."exams"("id") ON DELETE no action ON UPDATE no action;