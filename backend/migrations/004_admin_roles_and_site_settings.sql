-- Milestone OS-1: Multi-Admin Roles & Persistent Site Settings
-- Safe to apply on existing Bingo Studio databases.

ALTER TABLE users
  MODIFY COLUMN role ENUM('owner', 'admin', 'user') NOT NULL DEFAULT 'user';

CREATE TABLE IF NOT EXISTS site_settings (
  setting_key VARCHAR(80) NOT NULL,
  setting_value MEDIUMTEXT NULL,
  is_secret TINYINT(1) NOT NULL DEFAULT 0,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (setting_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO site_settings (setting_key, setting_value, is_secret)
VALUES ('schema_version', '4', 0)
ON DUPLICATE KEY UPDATE setting_value = '4';
