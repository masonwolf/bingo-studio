-- Migration 008: Email verification / password reset tokens & owner Stripe card orders
-- Strictly additive & backwards-compatible with main.

CREATE TABLE IF NOT EXISTS password_reset_tokens (
    token_hash CHAR(64) NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    expires_at DATETIME NOT NULL,
    used_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (token_hash),
    KEY idx_pw_reset_user (user_id),
    KEY idx_pw_reset_expires (expires_at),
    CONSTRAINT fk_pw_reset_user
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS email_verification_tokens (
    token_hash CHAR(64) NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    expires_at DATETIME NOT NULL,
    used_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (token_hash),
    KEY idx_email_verify_user (user_id),
    KEY idx_email_verify_expires (expires_at),
    CONSTRAINT fk_email_verify_user
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Add users.email_verified_at idempotently via Database::ensureEmailTokensAndStripeOrdersSchema
-- ALTER TABLE users ADD COLUMN email_verified_at DATETIME NULL;
-- UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL;

CREATE TABLE IF NOT EXISTS stripe_card_orders (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    stripe_session_id VARCHAR(128) NULL,
    game_session_id BIGINT UNSIGNED NOT NULL,
    round_number INT UNSIGNED NOT NULL DEFAULT 1,
    player_token CHAR(36) NOT NULL,
    display_name VARCHAR(40) NOT NULL,
    card_count INT UNSIGNED NOT NULL,
    unit_price_cents INT UNSIGNED NOT NULL,
    total_cents INT UNSIGNED NOT NULL,
    status ENUM('pending', 'paid', 'expired', 'refunded') NOT NULL DEFAULT 'pending',
    issued_seeds_json TEXT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    paid_at DATETIME NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uq_orders_stripe_session (stripe_session_id),
    KEY idx_orders_session_tok (game_session_id, player_token)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO site_settings (setting_key, setting_value, is_secret)
VALUES ('schema_version', '8', 0)
ON DUPLICATE KEY UPDATE setting_value = '8';
