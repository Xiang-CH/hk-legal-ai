-- Course-scoped prescribed judgment lists. CLE does not read this table.
-- Apply on the target database before loading a course case list.
-- Do not run this against production until the course rollout is intended.

CREATE TABLE "course_judgments" (
    "id" BIGSERIAL NOT NULL,
    "course_code" TEXT NOT NULL,
    "judgment_id" INTEGER NOT NULL,
    "source_citation" TEXT NOT NULL,
    "matched_by" TEXT NOT NULL,
    "source_row" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "course_judgments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "course_judgments_course_code_idx" ON "course_judgments"("course_code");

CREATE UNIQUE INDEX "course_judgments_course_code_judgment_id_key" ON "course_judgments"("course_code", "judgment_id");

ALTER TABLE "course_judgments" ADD CONSTRAINT "course_judgments_judgment_id_fkey" FOREIGN KEY ("judgment_id") REFERENCES "Judgment"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
