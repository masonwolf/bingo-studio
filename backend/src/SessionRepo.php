<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;

/**
 * Transactional MySQL Game Sessions & Stateless Mobile Player Card Issuance.
 * Uses 3-letter unambiguous uppercase codes (23^3 = 12,167 concurrent rooms)
 * with row-level locking (SELECT ... FOR UPDATE) for concurrent QR joins.
 */
final class SessionRepo
{
    private const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ';
    private const SESSION_TTL_HOURS = 72;
    public const MIN_PAID_CARD_PRICE_CENTS = 100; // $1.00 minimum when not free
    public const FEE_THRESHOLD_CENTS = 500;       // $0.00 platform fee up to $4.99; 10% at $5.00+
    public const PLATFORM_FEE_RATE = 0.10;        // 10% per card at $5.00 or more

    /**
     * Platform share per card for paid digital games (Stripe Connect application_fee_amount):
     *  - Free games ($0.00): 0 cents
     *  - Owner's own games (role === 'owner'): 0 cents
     *  - Pro hosts selling cards up to $4.99 (100–499 cents): 0 cents
     *  - Pro hosts selling cards at $5.00+ (500+ cents): 10% per card.
     */
    public static function platformFeePerCardCents(int $cardPriceCents, string $hostRole): int
    {
        if ($cardPriceCents < self::FEE_THRESHOLD_CENTS || $hostRole === 'owner') {
            return 0;
        }
        return (int)round($cardPriceCents * self::PLATFORM_FEE_RATE);
    }

    public static function calculateApplicationFeeCents(int $cardPriceCents, int $quantity, string $hostRole): int
    {
        $qty = max(0, $quantity);
        return self::platformFeePerCardCents($cardPriceCents, $hostRole) * $qty;
    }

    public static function sanitizeCode(string $raw): ?string
    {
        $clean = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $raw) ?? '');
        if (strlen($clean) < 3 || strlen($clean) > 10) {
            return null;
        }
        return $clean;
    }

    public static function pruneExpired(PDO $pdo): void
    {
        $pdo->exec("DELETE FROM game_sessions WHERE expires_at < UTC_TIMESTAMP() OR status = 'ended'");
    }

    private static function generateUniqueCode(PDO $pdo): string
    {
        $alpha = self::CODE_ALPHABET;
        $max = strlen($alpha) - 1;
        $chk = $pdo->prepare('SELECT id FROM game_sessions WHERE code = :c LIMIT 1');
        for ($attempt = 0; $attempt < 80; $attempt++) {
            $code = $alpha[random_int(0, $max)] . $alpha[random_int(0, $max)] . $alpha[random_int(0, $max)];
            $chk->execute([':c' => $code]);
            if ($chk->fetch() === false) {
                return $code;
            }
        }
        throw new \RuntimeException('Could not allocate a unique 3-letter game code. Please try again.');
    }

    /**
     * @return array{paper: int, mobile: int, total: int}
     */
    private static function getSeedCounts(PDO $pdo, int $sessionId): array
    {
        $stmt = $pdo->prepare(
            "SELECT
                SUM(CASE WHEN source = 'paper' THEN 1 ELSE 0 END) AS paper_cnt,
                SUM(CASE WHEN source = 'mobile' THEN 1 ELSE 0 END) AS mobile_cnt
             FROM session_issued_seeds
             WHERE session_id = :sid"
        );
        $stmt->execute([':sid' => $sessionId]);
        $r = $stmt->fetch();
        $paper = (int)($r['paper_cnt'] ?? 0);
        $mobile = (int)($r['mobile_cnt'] ?? 0);
        return ['paper' => $paper, 'mobile' => $mobile, 'total' => $paper + $mobile];
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    private static function formatSessionSummary(PDO $pdo, array $row): array
    {
        $drawn = [];
        if (!empty($row['drawn_keys_json']) && is_string($row['drawn_keys_json'])) {
            $d = json_decode($row['drawn_keys_json'], true);
            if (is_array($d)) {
                $drawn = array_values(array_map('strval', $d));
            }
        }
        $counts = self::getSeedCounts($pdo, (int)$row['id']);
        return [
            'id' => (int)$row['id'],
            'code' => (string)$row['code'],
            'libraryId' => (int)$row['library_id'],
            'libraryName' => (string)($row['library_name'] ?? 'Custom Bingo'),
            'started' => !empty($row['started']) || count($drawn) > 0,
            'drawnKeys' => $drawn,
            'drawnCount' => count($drawn),
            'cardPriceCents' => (int)$row['card_price_cents'],
            'maxCardsPerPlayer' => (int)$row['max_cards_per_player'],
            'seedCounts' => $counts,
            'createdAt' => $row['created_at'],
            'updatedAt' => $row['updated_at'],
            'expiresAt' => $row['expires_at'],
        ];
    }

    /**
     * Lists all active sessions owned by the current host user (optionally filtered by libraryId).
     *
     * @return array<int, array<string, mixed>>
     */
    public static function listForHost(PDO $pdo, int $hostUserId, ?int $libraryId = null): array
    {
        self::pruneExpired($pdo);
        $sql = "
            SELECT gs.*, l.name AS library_name
            FROM game_sessions gs
            INNER JOIN libraries l ON l.id = gs.library_id
            WHERE gs.host_user_id = :uid AND gs.status = 'active' AND gs.expires_at > UTC_TIMESTAMP()
        ";
        $params = [':uid' => $hostUserId];
        if ($libraryId !== null && $libraryId > 0) {
            $sql .= ' AND gs.library_id = :lid';
            $params[':lid'] = $libraryId;
        }
        $sql .= ' ORDER BY gs.updated_at DESC, gs.id DESC';
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        $out = [];
        foreach ($stmt->fetchAll() as $r) {
            $out[] = self::formatSessionSummary($pdo, $r);
        }
        return $out;
    }

    /**
     * Publishes a new session or updates an existing active session for the host's library.
     * When forceNewCode=true, deletes oldCode (invalidating its mobile seeds) and starts fresh (0 drawn).
     *
     * @param array<string, mixed> $hostUser
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function publish(PDO $pdo, array $hostUser, array $body): array
    {
        self::pruneExpired($pdo);
        $hostUserId = (int)$hostUser['id'];
        $libraryId = isset($body['libraryId']) ? (int)$body['libraryId'] : 0;
        if ($libraryId <= 0) {
            Http::json(400, ['ok' => false, 'error' => 'Valid libraryId is required.']);
        }

        $lib = LibraryRepo::getForUser($pdo, $hostUserId, $libraryId);
        if ($lib === null) {
            Http::json(404, ['ok' => false, 'error' => 'Library not found.']);
        }
        $needed = $lib['hasFreeSpace'] ? 24 : 25;
        if (count($lib['items']) < $needed) {
            Http::json(400, ['ok' => false, 'error' => 'Library needs at least ' . $needed . ' items before publishing a Game Code.']);
        }

        $forceNew = !empty($body['forceNewCode']);
        $oldCode = isset($body['oldCode']) ? self::sanitizeCode((string)$body['oldCode']) : null;
        $requestedCode = (!$forceNew && isset($body['code'])) ? self::sanitizeCode((string)$body['code']) : null;
        $priceCents = max(0, min(50000, (int)($body['cardPriceCents'] ?? 0)));
        if ($priceCents > 0 && !Auth::isProUser($hostUser)) {
            Http::json(403, [
                'ok' => false,
                'error' => 'Selling digital cards requires a one-time Pro license. Free accounts can host unlimited free digital games.',
            ]);
        }
        if ($priceCents > 0 && $priceCents < self::MIN_PAID_CARD_PRICE_CENTS) {
            Http::json(400, [
                'ok' => false,
                'error' => 'Paid cards require a minimum price of $1.00 per card (or $0.00 for free games).',
            ]);
        }
        $maxCards = max(1, min(20, (int)($body['maxCardsPerPlayer'] ?? 1)));

        $drawnKeys = [];
        if (!$forceNew && isset($body['drawnKeys']) && is_array($body['drawnKeys'])) {
            $drawnKeys = array_values(array_map('strval', $body['drawnKeys']));
        }
        $started = !$forceNew && (!empty($body['started']) || count($drawnKeys) > 0);
        $drawnJson = json_encode($drawnKeys, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);

        $pdo->beginTransaction();
        try {
            // If rolling over via New Code, delete old session (cascades & invalidates all old phone seeds)
            if ($forceNew && $oldCode !== null) {
                $delOld = $pdo->prepare('DELETE FROM game_sessions WHERE code = :c AND host_user_id = :uid');
                $delOld->execute([':c' => $oldCode, ':uid' => $hostUserId]);
            }

            $existing = null;
            if ($requestedCode !== null) {
                $sel = $pdo->prepare('SELECT * FROM game_sessions WHERE code = :c AND host_user_id = :uid LIMIT 1 FOR UPDATE');
                $sel->execute([':c' => $requestedCode, ':uid' => $hostUserId]);
                $row = $sel->fetch();
                if (is_array($row)) {
                    $existing = $row;
                }
            }

            if ($existing !== null) {
                $sessionId = (int)$existing['id'];
                $code = (string)$existing['code'];
                $upd = $pdo->prepare(
                    "UPDATE game_sessions
                     SET library_id = :lid,
                         started = :st,
                         started_at = CASE WHEN :st2 = 1 THEN COALESCE(started_at, UTC_TIMESTAMP()) ELSE NULL END,
                         drawn_keys_json = :dk,
                         card_price_cents = :price,
                         max_cards_per_player = :maxc,
                         status = 'active',
                         expires_at = UTC_TIMESTAMP() + INTERVAL " . self::SESSION_TTL_HOURS . " HOUR
                     WHERE id = :id"
                );
                $upd->execute([
                    ':lid' => $libraryId,
                    ':st' => $started ? 1 : 0,
                    ':st2' => $started ? 1 : 0,
                    ':dk' => $drawnJson,
                    ':price' => $priceCents,
                    ':maxc' => $maxCards,
                    ':id' => $sessionId,
                ]);
            } else {
                $code = self::generateUniqueCode($pdo);
                $ins = $pdo->prepare(
                    "INSERT INTO game_sessions
                        (code, host_user_id, library_id, started, started_at, drawn_keys_json, card_price_cents, max_cards_per_player, status, expires_at)
                     VALUES
                        (:code, :uid, :lid, :st, CASE WHEN :st2 = 1 THEN UTC_TIMESTAMP() ELSE NULL END, :dk, :price, :maxc, 'active', UTC_TIMESTAMP() + INTERVAL " . self::SESSION_TTL_HOURS . " HOUR)"
                );
                $ins->execute([
                    ':code' => $code,
                    ':uid' => $hostUserId,
                    ':lid' => $libraryId,
                    ':st' => $started ? 1 : 0,
                    ':st2' => $started ? 1 : 0,
                    ':dk' => $drawnJson,
                    ':price' => $priceCents,
                    ':maxc' => $maxCards,
                ]);
                $sessionId = (int)$pdo->lastInsertId();
            }

            // Copy all registered paper seeds for this library into session_issued_seeds
            if (!empty($lib['paperSeeds'])) {
                $insSeed = $pdo->prepare(
                    "INSERT IGNORE INTO session_issued_seeds (session_id, seed, source) VALUES (:sid, :seed, 'paper')"
                );
                foreach ($lib['paperSeeds'] as $pSeed) {
                    $sInt = (int)$pSeed;
                    if ($sInt > 0) {
                        $insSeed->execute([':sid' => $sessionId, ':seed' => $sInt]);
                    }
                }
            }

            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        $selFinal = $pdo->prepare(
            'SELECT gs.*, l.name AS library_name FROM game_sessions gs INNER JOIN libraries l ON l.id = gs.library_id WHERE gs.id = :id LIMIT 1'
        );
        $selFinal->execute([':id' => $sessionId]);
        $finalRow = $selFinal->fetch();
        return self::formatSessionSummary($pdo, $finalRow);
    }

    /**
     * Syncs live draw/undo/reset state to MySQL so callers can resume on any device or refresh.
     *
     * @param array<int, string> $drawnKeys
     * @return array<string, mixed>
     */
    public static function updateProgress(PDO $pdo, int $hostUserId, string $rawCode, array $drawnKeys): array
    {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid game code.']);
        }
        $cleanKeys = array_values(array_map('strval', $drawnKeys));
        $started = count($cleanKeys) > 0;
        $upd = $pdo->prepare(
            "UPDATE game_sessions
             SET started = :st,
                 started_at = CASE WHEN :st2 = 1 THEN COALESCE(started_at, UTC_TIMESTAMP()) ELSE NULL END,
                 drawn_keys_json = :dk,
                 expires_at = UTC_TIMESTAMP() + INTERVAL " . self::SESSION_TTL_HOURS . " HOUR
             WHERE code = :c AND host_user_id = :uid AND status = 'active'"
        );
        $upd->execute([
            ':st' => $started ? 1 : 0,
            ':st2' => $started ? 1 : 0,
            ':dk' => json_encode($cleanKeys, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
            ':c' => $code,
            ':uid' => $hostUserId,
        ]);
        if ($upd->rowCount() === 0) {
            // Confirm whether code exists at all
            $chk = $pdo->prepare('SELECT id FROM game_sessions WHERE code = :c AND host_user_id = :uid LIMIT 1');
            $chk->execute([':c' => $code, ':uid' => $hostUserId]);
            if ($chk->fetch() === false) {
                Http::json(404, ['ok' => false, 'error' => 'Active game session not found.']);
            }
        }
        return ['code' => $code, 'started' => $started, 'drawnCount' => count($cleanKeys)];
    }

    /**
     * Host-only: returns complete issued seed ledger + live draw count for a session.
     *
     * @return array<string, mixed>
     */
    public static function getLedger(PDO $pdo, int $hostUserId, string $rawCode): array
    {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid game code.']);
        }
        $stmt = $pdo->prepare(
            "SELECT * FROM game_sessions WHERE code = :c AND host_user_id = :uid AND status = 'active' AND expires_at > UTC_TIMESTAMP() LIMIT 1"
        );
        $stmt->execute([':c' => $code, ':uid' => $hostUserId]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            Http::json(404, ['ok' => false, 'error' => 'Game session "' . $code . '" not found.']);
        }

        $seedStmt = $pdo->prepare('SELECT seed, source, issued_at FROM session_issued_seeds WHERE session_id = :sid');
        $seedStmt->execute([':sid' => (int)$row['id']]);
        $issuedMap = [];
        $paper = 0;
        $mobile = 0;
        foreach ($seedStmt->fetchAll() as $s) {
            $src = ((string)$s['source'] === 'paper') ? 'paper' : 'mobile';
            if ($src === 'paper') {
                $paper++;
            } else {
                $mobile++;
            }
            $issuedMap[(string)$s['seed']] = ['source' => $src, 'issuedAt' => $s['issued_at']];
        }

        $drawn = [];
        if (!empty($row['drawn_keys_json']) && is_string($row['drawn_keys_json'])) {
            $d = json_decode($row['drawn_keys_json'], true);
            if (is_array($d)) {
                $drawn = array_values(array_map('strval', $d));
            }
        }

        return [
            'code' => $code,
            'started' => !empty($row['started']) || count($drawn) > 0,
            'drawnKeys' => $drawn,
            'drawnCount' => count($drawn),
            'issuedSeeds' => $issuedMap,
            'seedCounts' => ['paper' => $paper, 'mobile' => $mobile, 'total' => $paper + $mobile],
        ];
    }

    public static function endForHost(PDO $pdo, int $hostUserId, string $rawCode): void
    {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid game code.']);
        }
        $del = $pdo->prepare('DELETE FROM game_sessions WHERE code = :c AND host_user_id = :uid');
        $del->execute([':c' => $code, ':uid' => $hostUserId]);
    }

    /**
     * Propagates newly registered paper seeds into any active sessions for that library.
     *
     * @param array<int, int> $seeds
     */
    public static function syncPaperSeedsToActiveSessions(PDO $pdo, int $hostUserId, int $libraryId, array $seeds): void
    {
        if (empty($seeds)) {
            return;
        }
        $sel = $pdo->prepare(
            "SELECT id FROM game_sessions WHERE host_user_id = :uid AND library_id = :lid AND status = 'active' AND expires_at > UTC_TIMESTAMP()"
        );
        $sel->execute([':uid' => $hostUserId, ':lid' => $libraryId]);
        $sessions = $sel->fetchAll();
        if (empty($sessions)) {
            return;
        }
        $ins = $pdo->prepare("INSERT IGNORE INTO session_issued_seeds (session_id, seed, source) VALUES (:sid, :seed, 'paper')");
        foreach ($sessions as $s) {
            $sid = (int)$s['id'];
            foreach ($seeds as $seed) {
                if ((int)$seed > 0) {
                    $ins->execute([':sid' => $sid, ':seed' => (int)$seed]);
                }
            }
        }
    }

    /**
     * Public: lightweight session pre-join metadata for play/.
     *
     * @return array<string, mixed>
     */
    public static function publicGameInfo(PDO $pdo, string $rawCode): array
    {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Please enter a valid 3-letter game code.']);
        }
        $stmt = $pdo->prepare(
            "SELECT gs.code, gs.started, gs.card_price_cents, gs.max_cards_per_player, l.name AS library_name
             FROM game_sessions gs
             INNER JOIN libraries l ON l.id = gs.library_id
             WHERE gs.code = :c AND gs.status = 'active' AND gs.expires_at > UTC_TIMESTAMP()
             LIMIT 1"
        );
        $stmt->execute([':c' => $code]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            Http::json(404, ['ok' => false, 'error' => 'Game code "' . $code . '" was not found. Double-check the code with the caller.']);
        }
        return [
            'code' => (string)$row['code'],
            'libraryName' => (string)$row['library_name'],
            'gameTitle' => (string)$row['library_name'],
            'started' => !empty($row['started']),
            'cardPriceCents' => (int)$row['card_price_cents'],
            'maxCardsPerPlayer' => (int)$row['max_cards_per_player'],
        ];
    }

    /**
     * Public: transactional mobile player card issuance (SELECT ... FOR UPDATE).
     * Never returns drawnKeys or other players' issuedSeeds!
     *
     * @param array<int, mixed> $rawExistingSeeds
     * @return array<string, mixed>
     */
    public static function publicIssueCard(PDO $pdo, string $rawCode, array $rawExistingSeeds = []): array
    {
        $code = self::sanitizeCode($rawCode);
        if ($code === null) {
            Http::json(400, ['ok' => false, 'error' => 'Please enter a valid 3-letter game code.']);
        }

        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare(
                "SELECT gs.*, l.name AS library_name, l.has_free_space, l.columns_json, l.template_json
                 FROM game_sessions gs
                 INNER JOIN libraries l ON l.id = gs.library_id
                 WHERE gs.code = :c AND gs.status = 'active' AND gs.expires_at > UTC_TIMESTAMP()
                 LIMIT 1
                 FOR UPDATE"
            );
            $stmt->execute([':c' => $code]);
            $row = $stmt->fetch();
            if (!is_array($row)) {
                $pdo->rollBack();
                Http::json(404, ['ok' => false, 'error' => 'Game code "' . $code . '" was not found. Double-check the code with the caller.']);
            }

            $sessionId = (int)$row['id'];
            $priceCents = max(0, (int)$row['card_price_cents']);
            $maxCards = max(1, min(20, (int)$row['max_cards_per_player']));
            $started = !empty($row['started']);

            // Validate any seeds already saved on the player's phone against session_issued_seeds
            $validSeeds = [];
            if (!empty($rawExistingSeeds)) {
                $chkSeed = $pdo->prepare('SELECT seed FROM session_issued_seeds WHERE session_id = :sid AND seed = :seed LIMIT 1');
                foreach ($rawExistingSeeds as $rs) {
                    $n = (int)$rs;
                    if ($n > 0 && !in_array($n, $validSeeds, true)) {
                        $chkSeed->execute([':sid' => $sessionId, ':seed' => $n]);
                        if ($chkSeed->fetch() !== false) {
                            $validSeeds[] = $n;
                            if (count($validSeeds) >= $maxCards) {
                                break;
                            }
                        }
                    }
                }
            }

            $restored = false;
            if ($priceCents > 0) {
                if (count($validSeeds) > 0) {
                    $restored = true;
                } elseif ($started) {
                    $pdo->rollBack();
                    Http::json(409, [
                        'ok' => false,
                        'started' => true,
                        'error' => 'This game has started, please be patient until the next round is ready to begin.',
                    ]);
                } else {
                    $pdo->rollBack();
                    Http::json(402, [
                        'ok' => false,
                        'paymentRequired' => true,
                        'cardPriceCents' => $priceCents,
                        'maxCardsPerPlayer' => $maxCards,
                        'error' => 'Payment is required for this game, and Stripe Connect checkout is not enabled yet.',
                    ]);
                }
            } else {
                // Free game
                if (count($validSeeds) >= $maxCards) {
                    $restored = true;
                } elseif ($started) {
                    if (count($validSeeds) > 0) {
                        $restored = true;
                    } else {
                        $pdo->rollBack();
                        Http::json(409, [
                            'ok' => false,
                            'started' => true,
                            'error' => 'This game has started, please be patient until the next round is ready to begin.',
                        ]);
                    }
                } else {
                    // Issue fresh unique 6-digit seeds up to maxCards inside the locked transaction
                    $chkSeed = $pdo->prepare('SELECT id FROM session_issued_seeds WHERE session_id = :sid AND seed = :seed LIMIT 1');
                    $insSeed = $pdo->prepare("INSERT INTO session_issued_seeds (session_id, seed, source) VALUES (:sid, :seed, 'mobile')");
                    while (count($validSeeds) < $maxCards) {
                        $seed = null;
                        for ($attempt = 0; $attempt < 200; $attempt++) {
                            $cand = random_int(100000, 999999);
                            $chkSeed->execute([':sid' => $sessionId, ':seed' => $cand]);
                            if ($chkSeed->fetch() === false) {
                                $seed = $cand;
                                break;
                            }
                        }
                        if ($seed === null) {
                            $seed = random_int(1000000, 9999999);
                        }
                        $insSeed->execute([':sid' => $sessionId, ':seed' => $seed]);
                        $validSeeds[] = $seed;
                    }
                }
            }

            // Load public library items & design metadata (NO drawnKeys, NO other seeds)
            $itStmt = $pdo->prepare(
                'SELECT item_number, label, pinned_column, image_ref FROM library_items WHERE library_id = :lid ORDER BY sort_order ASC, id ASC'
            );
            $itStmt->execute([':lid' => (int)$row['library_id']]);
            $items = [];
            foreach ($itStmt->fetchAll() as $it) {
                $entry = [
                    'number' => (int)$it['item_number'],
                    'label' => (string)$it['label'],
                ];
                if ($it['pinned_column'] !== null) {
                    $entry['column'] = (int)$it['pinned_column'];
                }
                if (!empty($it['image_ref'])) {
                    $entry['imageDataUrl'] = (string)$it['image_ref'];
                }
                $items[] = $entry;
            }

            $colsRaw = !empty($row['columns_json']) && is_string($row['columns_json']) ? json_decode($row['columns_json'], true) : null;
            $cols = LibraryValidation::normalizeColumns(is_array($colsRaw) ? $colsRaw : null);
            $tplRaw = !empty($row['template_json']) && is_string($row['template_json']) ? json_decode($row['template_json'], true) : [];
            $tpl = is_array($tplRaw) ? $tplRaw : [];
            $tpl['freeSpace'] = !empty($row['has_free_space']);
            $tpl['columnLabels'] = array_map(
                static fn (string $v, int $i): string => $v !== '' ? $v : LibraryValidation::DEFAULT_COL_CODES[$i],
                $cols['labels'],
                array_keys($cols['labels'])
            );
            $tpl['columnColors'] = $cols['colors'];

            $pdo->commit();

            return [
                'ok' => true,
                'seeds' => $validSeeds,
                'seed' => $validSeeds[0],
                'restored' => $restored,
                'game' => [
                    'code' => (string)$row['code'],
                    'libraryName' => (string)$row['library_name'],
                    'gameTitle' => (string)$row['library_name'],
                    'hasFreeSpace' => !empty($row['has_free_space']),
                    'started' => $started,
                    'cardPriceCents' => $priceCents,
                    'maxCardsPerPlayer' => $maxCards,
                    'columns' => $cols,
                    'template' => $tpl,
                    'items' => $items,
                ],
            ];
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }
}
