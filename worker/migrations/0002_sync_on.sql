-- Backup and sync ship in the app from this version on. The switch stays for emergencies:
-- UPDATE flags SET value = 'false' WHERE key = 'sync_enabled';
UPDATE flags SET value = 'true' WHERE key = 'sync_enabled';
