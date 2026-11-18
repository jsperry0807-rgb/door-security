DROP INDEX "doors_code_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "doors_code_lower_unique" ON "doors" USING btree (lower("code"));