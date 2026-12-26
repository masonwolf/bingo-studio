<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;

/**
 * Shared hardened PDO MySQL connection factory.
 * Uses native prepared statements, UTF8MB4, and strict error mode.
 */
final class Database
{
    private static ?PDO $pdo = null;
    private static bool $schemaEnsured = false;

    public static function connection(): PDO
    {
        if (self::$pdo !== null) {
            return self::$pdo;
        }

        $host = (string)Config::get('db_host', 'localhost');
        $port = (int)Config::get('db_port', 3306);
        $name = (string)Config::get('db_name', '');
        $user = (string)Config::get('db_user', '');
        $pass = (string)Config::get('db_pass', '');
        $charset = (string)Config::get('db_charset', 'utf8mb4');

        if ($name === '' || $user === '') {
            throw new \RuntimeException('Database credentials are not configured.');
        }

        $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=%s', $host, $port, $name, $charset);
        self::$pdo = new PDO($dsn, $user, $pass, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_STRINGIFY_FETCHES => false,
        ]);

        return self::$pdo;
    }

    /**
     * Idempotently applies Migration 002 (users.plan, plan_purchased_at, stripe_customer_id)
     * if missing on an existing database. Safe to call from /health.
     */
    public static function ensurePlanSchema(PDO $pdo): bool
    {
        $cols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM users')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $cols[(string)$c['Field']] = true;
            }
        }
        if (!isset($cols['plan'])) {
            $pdo->exec("ALTER TABLE users ADD COLUMN plan ENUM('free', 'pro') NOT NULL DEFAULT 'free' AFTER role");
            $pdo->exec("UPDATE users SET plan = 'pro' WHERE role = 'owner'");
        }
        if (!isset($cols['plan_purchased_at'])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN plan_purchased_at DATETIME NULL AFTER plan');
        }
        if (!isset($cols['stripe_customer_id'])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN stripe_customer_id VARCHAR(64) NULL AFTER stripe_onboarding_complete');
        }
        return true;
    }

    /**
     * Idempotently applies Migration 003 (session_players, session_bingo_claims,
     * session_issued_seeds.player_id/round_number, game_sessions.round_number/play_along_enabled/auto_draw_seconds/show_qr_lobby).
     * Safe to call repeatedly from /health.
     */
    public static function ensureMilestone8Schema(PDO $pdo): bool
    {
        $pdo->exec(
            "CREATE TABLE IF NOT EXISTS session_players (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                session_id BIGINT UNSIGNED NOT NULL,
                player_token CHAR(36) NOT NULL,
                display_name VARCHAR(40) NOT NULL,
                is_host TINYINT(1) NOT NULL DEFAULT 0,
                round_number INT UNSIGNED NOT NULL DEFAULT 1,
                away_since DATETIME NULL,
                left_at DATETIME NULL,
                joined_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (id),
                UNIQUE KEY uq_session_players_token (session_id, player_token),
                KEY idx_session_players_session (session_id, joined_at),
                CONSTRAINT fk_session_players_session
                    FOREIGN KEY (session_id) REFERENCES game_sessions (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );

        $pdo->exec(
            "CREATE TABLE IF NOT EXISTS session_bingo_claims (
                id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
                session_id BIGINT UNSIGNED NOT NULL,
                round_number INT UNSIGNED NOT NULL DEFAULT 1,
                player_id BIGINT UNSIGNED NOT NULL,
                display_name VARCHAR(40) NOT NULL,
                status ENUM('pending', 'verifying', 'bingo', 'no_bingo', 'superseded') NOT NULL DEFAULT 'pending',
                winning_seed INT UNSIGNED NULL,
                winning_detail_json JSON NULL,
                winning_seeds_json JSON NULL,
                drawn_count_at_claim INT UNSIGNED NOT NULL DEFAULT 0,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                resolved_at DATETIME NULL,
                PRIMARY KEY (id),
                UNIQUE KEY uq_claims_player_round_draw (session_id, round_number, player_id, drawn_count_at_claim),
                KEY idx_claims_session_status_id (session_id, round_number, status, id),
                KEY idx_claims_player (player_id, created_at),
                CONSTRAINT fk_claims_session
                    FOREIGN KEY (session_id) REFERENCES game_sessions (id) ON DELETE CASCADE,
                CONSTRAINT fk_claims_player
                    FOREIGN KEY (player_id) REFERENCES session_players (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );

        $playerCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM session_players')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $playerCols[(string)$c['Field']] = true;
            }
        }
        if (!isset($playerCols['left_at'])) {
            $pdo->exec('ALTER TABLE session_players ADD COLUMN left_at DATETIME NULL AFTER away_since');
        }

        $seedCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM session_issued_seeds')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $seedCols[(string)$c['Field']] = true;
            }
        }
        if (!isset($seedCols['player_id'])) {
            $pdo->exec('ALTER TABLE session_issued_seeds ADD COLUMN player_id BIGINT UNSIGNED NULL AFTER source');
        }
        if (!isset($seedCols['round_number'])) {
            $pdo->exec('ALTER TABLE session_issued_seeds ADD COLUMN round_number INT UNSIGNED NOT NULL DEFAULT 1 AFTER player_id');
        }
        if (!isset($seedCols['won_at'])) {
            $pdo->exec('ALTER TABLE session_issued_seeds ADD COLUMN won_at DATETIME NULL AFTER round_number');
        }
        if (!isset($seedCols['winning_detail'])) {
            $pdo->exec('ALTER TABLE session_issued_seeds ADD COLUMN winning_detail VARCHAR(255) NULL AFTER won_at');
        }

        $claimCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM session_bingo_claims')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $claimCols[(string)$c['Field']] = true;
            }
        }
        if (!isset($claimCols['winning_seeds_json'])) {
            $pdo->exec('ALTER TABLE session_bingo_claims ADD COLUMN winning_seeds_json JSON NULL AFTER winning_detail_json');
        }
        $seedIdx = [];
        foreach ($pdo->query('SHOW INDEX FROM session_issued_seeds')->fetchAll() as $ix) {
            if (isset($ix['Key_name'])) {
                $seedIdx[(string)$ix['Key_name']] = true;
            }
        }
        if (!isset($seedIdx['idx_session_seeds_player_round'])) {
            $pdo->exec('ALTER TABLE session_issued_seeds ADD KEY idx_session_seeds_player_round (session_id, player_id, round_number)');
        }

        $sessCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM game_sessions')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $sessCols[(string)$c['Field']] = true;
            }
        }
        if (!isset($sessCols['round_number'])) {
            $pdo->exec('ALTER TABLE game_sessions ADD COLUMN round_number INT UNSIGNED NOT NULL DEFAULT 1 AFTER started');
        }
        if (!isset($sessCols['play_along_enabled'])) {
            $pdo->exec('ALTER TABLE game_sessions ADD COLUMN play_along_enabled TINYINT(1) NOT NULL DEFAULT 0 AFTER max_cards_per_player');
        }
        if (!isset($sessCols['auto_draw_seconds'])) {
            $pdo->exec('ALTER TABLE game_sessions ADD COLUMN auto_draw_seconds SMALLINT UNSIGNED NULL AFTER play_along_enabled');
        }
        if (!isset($sessCols['show_qr_lobby'])) {
            $pdo->exec('ALTER TABLE game_sessions ADD COLUMN show_qr_lobby TINYINT(1) NOT NULL DEFAULT 1 AFTER auto_draw_seconds');
        }

        return true;
    }

    /**
     * Idempotently applies Migration 004 (multi-admin role ENUM + site_settings table).
     */
    public static function ensureAdminAndSettingsSchema(PDO $pdo): bool
    {
        $roleCol = $pdo->query("SHOW COLUMNS FROM users LIKE 'role'")->fetch();
        $roleType = is_array($roleCol) ? strtolower((string)($roleCol['Type'] ?? '')) : '';
        if ($roleType !== '' && !str_contains($roleType, "'admin'")) {
            $pdo->exec("ALTER TABLE users MODIFY COLUMN role ENUM('owner', 'admin', 'user') NOT NULL DEFAULT 'user'");
        }

        $pdo->exec(
            "CREATE TABLE IF NOT EXISTS site_settings (
                setting_key VARCHAR(80) NOT NULL,
                setting_value MEDIUMTEXT NULL,
                is_secret TINYINT(1) NOT NULL DEFAULT 0,
                updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                PRIMARY KEY (setting_key)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '4', 0)
             ON DUPLICATE KEY UPDATE setting_value = '4'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Idempotently applies Migration 005 (catalog_packs.access_tier, price_cents, pro_price_cents)
     * and ensures schema_version = '5'.
     */
    public static function ensureCatalogTiersSchema(PDO $pdo): bool
    {
        $cols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM catalog_packs')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $cols[(string)$c['Field']] = true;
            }
        }
        if (!isset($cols['access_tier'])) {
            $pdo->exec("ALTER TABLE catalog_packs ADD COLUMN access_tier ENUM('draft', 'published', 'pro', 'licensed') NOT NULL DEFAULT 'draft' AFTER is_published");
            $pdo->exec("UPDATE catalog_packs SET access_tier = CASE WHEN is_published = 1 THEN 'published' ELSE 'draft' END WHERE access_tier = 'draft' AND is_published = 1");
        }
        if (!isset($cols['price_cents'])) {
            $pdo->exec('ALTER TABLE catalog_packs ADD COLUMN price_cents INT UNSIGNED NULL AFTER access_tier');
        }
        if (!isset($cols['pro_price_cents'])) {
            $pdo->exec('ALTER TABLE catalog_packs ADD COLUMN pro_price_cents INT UNSIGNED NULL AFTER price_cents');
        }

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '5', 0)
             ON DUPLICATE KEY UPDATE setting_value = '5'"
        );
        $stmt->execute();

        // Auto-seed Classic 75-Ball Bingo once when catalog is empty and an owner exists
        CatalogRepo::ensureClassicBingoSeeded($pdo);

        return true;
    }

    /**
     * Idempotently applies Migration 006 (TOTP 2FA columns on users + auth_2fa_challenges table)
     * and ensures schema_version = '6'.
     */
    public static function ensureTotpSchema(PDO $pdo): bool
    {
        $cols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM users')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $cols[(string)$c['Field']] = true;
            }
        }
        if (!isset($cols['totp_secret'])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN totp_secret VARCHAR(255) NULL AFTER password_hash');
        }
        if (!isset($cols['totp_enabled'])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN totp_enabled TINYINT(1) NOT NULL DEFAULT 0 AFTER totp_secret');
        }
        if (!isset($cols['totp_recovery_hashes_json'])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN totp_recovery_hashes_json TEXT NULL AFTER totp_enabled');
        }

        $pdo->exec(
            "CREATE TABLE IF NOT EXISTS auth_2fa_challenges (
                token_hash CHAR(64) NOT NULL,
                user_id BIGINT UNSIGNED NOT NULL,
                channel ENUM('web', 'api') NOT NULL DEFAULT 'web',
                device_name VARCHAR(120) NULL,
                expires_at DATETIME NOT NULL,
                created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (token_hash),
                KEY idx_2fa_expires (expires_at),
                CONSTRAINT fk_2fa_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '6', 0)
             ON DUPLICATE KEY UPDATE setting_value = '6'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Idempotently applies Migration 007 (per-session game_sessions.has_free_space nullable override
     * and per-paper-seed library_paper_seeds.has_free_space) and ensures schema_version = '7'.
     */
    public static function ensureFreeSpaceToggleSchema(PDO $pdo): bool
    {
        $sessCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM game_sessions')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $sessCols[(string)$c['Field']] = true;
            }
        }
        if (!isset($sessCols['has_free_space'])) {
            $pdo->exec('ALTER TABLE game_sessions ADD COLUMN has_free_space TINYINT(1) NULL DEFAULT NULL AFTER play_along_enabled');
        }

        $seedCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM library_paper_seeds')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $seedCols[(string)$c['Field']] = true;
            }
        }
        if (!isset($seedCols['has_free_space'])) {
            $pdo->exec('ALTER TABLE library_paper_seeds ADD COLUMN has_free_space TINYINT(1) NOT NULL DEFAULT 1 AFTER batch_label');
        }

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '7', 0)
             ON DUPLICATE KEY UPDATE setting_value = '7'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Idempotently applies Migration 008 (password_reset_tokens, email_verification_tokens,
     * users.email_verified_at backfill, stripe_card_orders) and ensures schema_version = '8'.
     */
    public static function ensureEmailTokensAndStripeOrdersSchema(PDO $pdo): bool
    {
        $pdo->exec(
            "CREATE TABLE IF NOT EXISTS password_reset_tokens (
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
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );

        $pdo->exec(
            "CREATE TABLE IF NOT EXISTS email_verification_tokens (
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
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );

        $userCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM users')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $userCols[(string)$c['Field']] = true;
            }
        }
        if (!isset($userCols['email_verified_at'])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN email_verified_at DATETIME NULL');
            $pdo->exec('UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL');
        }

        $pdo->exec(
            "CREATE TABLE IF NOT EXISTS stripe_card_orders (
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
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"
        );

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '8', 0)
             ON DUPLICATE KEY UPDATE setting_value = '8'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Idempotently applies Migration 009 (users.can_sell_cards) and ensures schema_version = '9'.
     */
    public static function ensureAuthorizedCardSellersSchema(PDO $pdo): bool
    {
        $userCols = [];
        foreach ($pdo->query('SHOW COLUMNS FROM users')->fetchAll() as $c) {
            if (isset($c['Field'])) {
                $userCols[(string)$c['Field']] = true;
            }
        }
        if (!isset($userCols['can_sell_cards'])) {
            $pdo->exec('ALTER TABLE users ADD COLUMN can_sell_cards TINYINT(1) NOT NULL DEFAULT 0 AFTER max_libraries');
        }

        $stmt = $pdo->prepare(
            "INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES ('schema_version', '9', 0)
             ON DUPLICATE KEY UPDATE setting_value = '9'"
        );
        $stmt->execute();

        return true;
    }

    /**
     * Fast-path idempotent schema bootstrapper.
     * Normal requests do at most 1 tiny PK lookup on site_settings('schema_version').
     */
    public static function ensureAllSchemas(PDO $pdo): bool
    {
        if (self::$schemaEnsured) {
            return true;
        }

        try {
            $ver = $pdo->query("SELECT setting_value FROM site_settings WHERE setting_key = 'schema_version' LIMIT 1")->fetchColumn();
            if ($ver === '9') {
                self::$schemaEnsured = true;
                return true;
            }
        } catch (\Throwable $e) {
            // Table doesn't exist yet -> fall through to full migration run
        }

        self::ensurePlanSchema($pdo);
        self::ensureMilestone8Schema($pdo);
        self::ensureAdminAndSettingsSchema($pdo);
        self::ensureCatalogTiersSchema($pdo);
        self::ensureTotpSchema($pdo);
        self::ensureFreeSpaceToggleSchema($pdo);
        self::ensureEmailTokensAndStripeOrdersSchema($pdo);
        self::ensureAuthorizedCardSellersSchema($pdo);
        self::$schemaEnsured = true;
        return true;
    }
}
