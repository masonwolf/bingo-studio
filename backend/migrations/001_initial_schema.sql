-- Bingo Studio — Initial Multi-Tenant Schema (Milestone 1)
-- Target: MySQL 8.0+ / MariaDB 10.6+ (InnoDB, utf8mb4)

SET NAMES utf8mb4;
SET time_zone = '+00:00';

-- 1. Users (unified table for regular Studio users and the platform Owner)
CREATE TABLE IF NOT EXISTS users (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    email VARCHAR(255) NOT NULL,
    username VARCHAR(64) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('user', 'owner') NOT NULL DEFAULT 'user',
    status ENUM('active', 'suspended') NOT NULL DEFAULT 'active',
    max_libraries INT UNSIGNED NOT NULL DEFAULT 25,
    display_settings_json JSON NULL,
    stripe_account_id VARCHAR(64) NULL,
    stripe_onboarding_complete TINYINT(1) NOT NULL DEFAULT 0,
    last_login_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_users_email (email),
    UNIQUE KEY uq_users_username (username),
    KEY idx_users_role_status (role, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Revocable API Bearer Tokens (Native Android Caller App persistent login)
CREATE TABLE IF NOT EXISTS user_api_tokens (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id BIGINT UNSIGNED NOT NULL,
    token_hash CHAR(64) NOT NULL,
    device_name VARCHAR(120) NOT NULL DEFAULT 'Android Caller',
    last_used_at DATETIME NULL,
    expires_at DATETIME NULL,
    revoked_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_api_tokens_hash (token_hash),
    KEY idx_api_tokens_user (user_id, revoked_at),
    CONSTRAINT fk_api_tokens_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Password Reset Tokens
CREATE TABLE IF NOT EXISTS password_resets (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id BIGINT UNSIGNED NOT NULL,
    token_hash CHAR(64) NOT NULL,
    expires_at DATETIME NOT NULL,
    used_at DATETIME NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_pw_resets_hash (token_hash),
    KEY idx_pw_resets_user (user_id),
    CONSTRAINT fk_pw_resets_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Owner-Curated Shared Catalog Packs (Content Blueprints ONLY — no has_free_space or paper seeds)
CREATE TABLE IF NOT EXISTS catalog_packs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    slug VARCHAR(96) NOT NULL,
    name VARCHAR(160) NOT NULL,
    description TEXT NULL,
    default_columns_json JSON NULL,
    is_published TINYINT(1) NOT NULL DEFAULT 0,
    created_by_user_id BIGINT UNSIGNED NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_catalog_packs_slug (slug),
    KEY idx_catalog_packs_published (is_published),
    CONSTRAINT fk_catalog_packs_creator FOREIGN KEY (created_by_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS catalog_pack_items (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    pack_id BIGINT UNSIGNED NOT NULL,
    item_number INT NOT NULL,
    label VARCHAR(200) NOT NULL,
    pinned_column TINYINT UNSIGNED NULL,
    image_ref VARCHAR(512) NULL,
    sort_order INT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    KEY idx_catalog_items_pack (pack_id, sort_order),
    CONSTRAINT fk_catalog_items_pack FOREIGN KEY (pack_id) REFERENCES catalog_packs (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. User-Owned Playable & Printable Libraries (Always owned by exactly one user)
CREATE TABLE IF NOT EXISTS libraries (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    owner_user_id BIGINT UNSIGNED NOT NULL,
    source_pack_id BIGINT UNSIGNED NULL,
    slug VARCHAR(96) NOT NULL,
    name VARCHAR(160) NOT NULL,
    image_mode ENUM('text_only', 'curated', 'external_url') NOT NULL DEFAULT 'text_only',
    has_free_space TINYINT(1) NOT NULL DEFAULT 1,
    columns_json JSON NULL,
    template_json JSON NULL,
    fingerprint VARCHAR(32) NOT NULL DEFAULT '',
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_libraries_owner_slug (owner_user_id, slug),
    KEY idx_libraries_owner_updated (owner_user_id, updated_at),
    CONSTRAINT fk_libraries_owner FOREIGN KEY (owner_user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_libraries_source_pack FOREIGN KEY (source_pack_id) REFERENCES catalog_packs (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS library_items (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    library_id BIGINT UNSIGNED NOT NULL,
    item_number INT NOT NULL,
    label VARCHAR(200) NOT NULL,
    pinned_column TINYINT UNSIGNED NULL,
    image_ref VARCHAR(512) NULL,
    sort_order INT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (id),
    KEY idx_library_items_lib (library_id, sort_order),
    CONSTRAINT fk_library_items_lib FOREIGN KEY (library_id) REFERENCES libraries (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Registered Printed Paper Card Seeds (strictly isolated per user-owned library)
CREATE TABLE IF NOT EXISTS library_paper_seeds (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    library_id BIGINT UNSIGNED NOT NULL,
    seed INT UNSIGNED NOT NULL,
    batch_label VARCHAR(160) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_paper_seeds_lib_seed (library_id, seed),
    CONSTRAINT fk_paper_seeds_lib FOREIGN KEY (library_id) REFERENCES libraries (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Live Game Sessions (3-letter unambiguous uppercase code)
CREATE TABLE IF NOT EXISTS game_sessions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    code CHAR(3) NOT NULL,
    host_user_id BIGINT UNSIGNED NOT NULL,
    library_id BIGINT UNSIGNED NOT NULL,
    started TINYINT(1) NOT NULL DEFAULT 0,
    started_at DATETIME NULL,
    drawn_keys_json JSON NULL,
    card_price_cents INT UNSIGNED NOT NULL DEFAULT 0,
    max_cards_per_player TINYINT UNSIGNED NOT NULL DEFAULT 1,
    status ENUM('active', 'ended') NOT NULL DEFAULT 'active',
    expires_at DATETIME NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_game_sessions_code (code),
    KEY idx_game_sessions_host_status (host_user_id, status, updated_at),
    KEY idx_game_sessions_expires (expires_at),
    CONSTRAINT fk_game_sessions_host FOREIGN KEY (host_user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_game_sessions_lib FOREIGN KEY (library_id) REFERENCES libraries (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Seeds Issued Inside a Live Game Session (mobile phones + copied paper seeds)
CREATE TABLE IF NOT EXISTS session_issued_seeds (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    session_id BIGINT UNSIGNED NOT NULL,
    seed INT UNSIGNED NOT NULL,
    source ENUM('mobile', 'paper') NOT NULL DEFAULT 'mobile',
    issued_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_session_seeds_seed (session_id, seed),
    CONSTRAINT fk_session_seeds_session FOREIGN KEY (session_id) REFERENCES game_sessions (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Login Rate Limiting (IP + username sliding window)
CREATE TABLE IF NOT EXISTS login_attempts (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    ip_hash CHAR(64) NOT NULL,
    attempted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_login_attempts_ip_time (ip_hash, attempted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 10. Owner Admin Audit Log
CREATE TABLE IF NOT EXISTS admin_audit_log (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    admin_user_id BIGINT UNSIGNED NOT NULL,
    action VARCHAR(80) NOT NULL,
    target_user_id BIGINT UNSIGNED NULL,
    detail_json JSON NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_audit_admin_time (admin_user_id, created_at),
    CONSTRAINT fk_audit_admin FOREIGN KEY (admin_user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
