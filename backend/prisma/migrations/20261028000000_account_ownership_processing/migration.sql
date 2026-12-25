ALTER TABLE "User" ADD COLUMN "createdById" TEXT REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Answer" ADD COLUMN "evaluationStatus" TEXT NOT NULL DEFAULT 'completed';

CREATE INDEX "User_createdById_idx" ON "User"("createdById");

