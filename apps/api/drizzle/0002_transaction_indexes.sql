CREATE INDEX `transactions_card_deleted_idx` ON `transactions` (`card_id`,`deleted_at`);--> statement-breakpoint
CREATE INDEX `transactions_owner_date_idx` ON `transactions` (`owner_id`,`date`);