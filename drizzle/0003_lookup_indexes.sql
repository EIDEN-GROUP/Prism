CREATE INDEX "leads_campaign" ON "leads" USING btree ("campaign_id","submitted_at");--> statement-breakpoint
CREATE INDEX "notes_lead" ON "notes" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "sync_jobs_account_status" ON "sync_jobs" USING btree ("ad_account_id","status");--> statement-breakpoint
CREATE INDEX "tasks_lead" ON "tasks" USING btree ("lead_id");