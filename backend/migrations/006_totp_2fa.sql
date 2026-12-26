-- Milestone OS-3: Mandatory TOTP 2FA for owner & admin accounts
-- Strictly additive & backwards-compatible with main.

ALTER TABLE users
  ADD COLUMN totp_secret VARCHAR(255) NULL AFTER password_hash,
  ADD COLUMN totp_enabled TINYINT(1) NOT NULL DEFAULT 0 AFTER totp_secret,
  ADD COLUMN totp_recovery_hashes_json TEXT NULL AFTER totp_enabled;

CREATE TABLE IF NOT EXISTS auth_2fa_challenges (
  token_hash CHAR(64) NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  channel ENUM('web', 'api') NOT NULL DEFAULT 'web',
  device_name VARCHAR(120) NULL,
  expires_at DATETIME NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (token_hash),
  KEY idx_2fa_expires (expires_at),
  CONSTRAINT fk_2fa_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO site_settings (setting_key, setting_value, is_secret)
VALUES ('schema_version', '6', 0)
ON DUPLICATE KEY UPDATE setting_value = '6';
