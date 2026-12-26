-- Milestone OS-4: Unified Per-Session & Per-Paper-Seed FREE Space Toggle
-- Strictly additive & backwards-compatible with main.

ALTER TABLE game_sessions
  ADD COLUMN has_free_space TINYINT(1) NULL DEFAULT NULL AFTER play_along_enabled;

ALTER TABLE library_paper_seeds
  ADD COLUMN has_free_space TINYINT(1) NOT NULL DEFAULT 1 AFTER batch_label;

INSERT INTO site_settings (setting_key, setting_value, is_secret)
VALUES ('schema_version', '7', 0)
ON DUPLICATE KEY UPDATE setting_value = '7';
