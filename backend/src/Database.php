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
}
