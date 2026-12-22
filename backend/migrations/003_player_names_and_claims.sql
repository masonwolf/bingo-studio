-- Bingo Studio — Migration 003: Player Names, Lobby Roster & FIFO BINGO Claims (Milestone 8.1)
-- Target: MySQL 8.0+ / MariaDB 10.6+ (InnoDB, utf8mb4)

-- 1. Registered electronic players inside a live game session
CREATE TABLE IF NOT EXISTS session_players (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. FIFO queue of BINGO! button presses inside a live session
CREATE TABLE IF NOT EXISTS session_bingo_claims (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Link issued digital seeds to a player & round (nullable player_id for paper seeds / legacy clients)
ALTER TABLE session_issued_seeds
    ADD COLUMN player_id BIGINT UNSIGNED NULL AFTER source,
    ADD COLUMN round_number INT UNSIGNED NOT NULL DEFAULT 1 AFTER player_id,
    ADD COLUMN won_at DATETIME NULL AFTER round_number,
    ADD COLUMN winning_detail VARCHAR(255) NULL AFTER won_at,
    ADD KEY idx_session_seeds_player_round (session_id, player_id, round_number);

-- 4. Session-level round tracking, Play-Along, auto-draw & QR lobby state
ALTER TABLE game_sessions
    ADD COLUMN round_number INT UNSIGNED NOT NULL DEFAULT 1 AFTER started,
    ADD COLUMN play_along_enabled TINYINT(1) NOT NULL DEFAULT 0 AFTER max_cards_per_player,
    ADD COLUMN auto_draw_seconds SMALLINT UNSIGNED NULL AFTER play_along_enabled,
    ADD COLUMN show_qr_lobby TINYINT(1) NOT NULL DEFAULT 1 AFTER auto_draw_seconds;
