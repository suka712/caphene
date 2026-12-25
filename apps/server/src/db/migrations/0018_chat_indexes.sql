CREATE INDEX "matches_user_idx" ON "matches" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "matches_matched_user_idx" ON "matches" USING btree ("matched_user_id");--> statement-breakpoint
CREATE INDEX "messages_match_idx" ON "messages" USING btree ("match_id","id");--> statement-breakpoint
CREATE INDEX "messages_unread_idx" ON "messages" USING btree ("match_id") WHERE "messages"."read_at" IS NULL;