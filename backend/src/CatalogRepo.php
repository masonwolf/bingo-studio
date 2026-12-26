<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;
use ZipArchive;

/**
 * Shared Catalog Packs (curated blueprints in catalog_packs + catalog_pack_items).
 * Packs have NO has_free_space, NO template, and NO paper seeds.
 * Importing a pack instantiates an isolated user-owned row in libraries + library_items.
 */
final class CatalogRepo
{
    private const VALID_TIERS = ['draft', 'published', 'pro', 'licensed'];
    private const ZIP_ALLOWED_EXT = ['json', 'csv', 'png', 'jpg', 'jpeg', 'webp'];
    private const MAX_ZIP_ENTRIES = 2000;
    private const MAX_ZIP_UNCOMPRESSED_BYTES = 512 * 1024 * 1024; // 512 MB safety ceiling

    public static function normalizeTier(?string $raw, bool $fallbackPublished = false): string
    {
        $t = strtolower(trim((string)($raw ?? '')));
        if (in_array($t, self::VALID_TIERS, true)) {
            return $t;
        }
        return $fallbackPublished ? 'published' : 'draft';
    }

    public static function isTierPublished(string $tier): bool
    {
        return $tier !== 'draft';
    }

    private static function rrmdir(string $dir): void
    {
        if (!is_dir($dir)) {
            return;
        }
        $items = @scandir($dir);
        if (!is_array($items)) {
            return;
        }
        foreach ($items as $item) {
            if ($item === '.' || $item === '..') {
                continue;
            }
            $path = $dir . DIRECTORY_SEPARATOR . $item;
            if (is_dir($path) && !is_link($path)) {
                self::rrmdir($path);
            } else {
                @unlink($path);
            }
        }
        @rmdir($dir);
    }

    private static function safeDeleteCuratedSlugDir(string $slug): void
    {
        if (!preg_match('/^[a-z0-9-]+$/', $slug)) {
            return;
        }
        $base = CuratedMedia::curatedBaseDir();
        $target = $base . DIRECTORY_SEPARATOR . $slug;
        $realBase = @realpath($base);
        $realTarget = @realpath($target);
        if ($realBase === false || $realTarget === false) {
            return;
        }
        if (strpos($realTarget, $realBase . DIRECTORY_SEPARATOR) !== 0) {
            return;
        }
        self::rrmdir($realTarget);
    }

    private static function dirSizeBytes(string $dir): int
    {
        if (!is_dir($dir)) {
            return 0;
        }
        $total = 0;
        $it = new \RecursiveIteratorIterator(
            new \RecursiveDirectoryIterator($dir, \FilesystemIterator::SKIP_DOTS)
        );
        foreach ($it as $f) {
            if ($f->isFile()) {
                $total += (int)$f->getSize();
            }
        }
        return $total;
    }

    public static function parseIniBytes(string $val): int
    {
        $val = trim($val);
        if ($val === '') {
            return 0;
        }
        $last = strtolower($val[strlen($val) - 1]);
        $num = (int)$val;
        return match ($last) {
            'g' => $num * 1024 * 1024 * 1024,
            'm' => $num * 1024 * 1024,
            'k' => $num * 1024,
            default => $num,
        };
    }

    /**
     * @return array<string, mixed>
     */
    public static function getUploadLimits(): array
    {
        $uploadMax = self::parseIniBytes((string)ini_get('upload_max_filesize'));
        $postMax = self::parseIniBytes((string)ini_get('post_max_size'));
        $effective = ($uploadMax > 0 && $postMax > 0) ? min($uploadMax, $postMax) : max($uploadMax, $postMax);
        return [
            'ok' => true,
            'zipAvailable' => class_exists('ZipArchive'),
            'uploadMaxBytes' => $uploadMax,
            'postMaxBytes' => $postMax,
            'effectiveMaxUploadBytes' => $effective,
        ];
    }

    /**
     * Auto-seeds ONLY Classic 75-Ball Bingo once when catalog_packs is empty and an owner exists.
     */
    public static function ensureClassicBingoSeeded(PDO $pdo): void
    {
        try {
            $flag = $pdo->query("SELECT setting_value FROM site_settings WHERE setting_key = 'classic_pack_seeded' LIMIT 1")->fetchColumn();
            if ($flag === '1') {
                return;
            }
            $packCount = (int)$pdo->query('SELECT COUNT(*) FROM catalog_packs')->fetchColumn();
            if ($packCount > 0) {
                $mark = $pdo->prepare(
                    "INSERT INTO site_settings (setting_key, setting_value, is_secret)
                     VALUES ('classic_pack_seeded', '1', 0)
                     ON DUPLICATE KEY UPDATE setting_value = '1'"
                );
                $mark->execute();
                return;
            }
            $ownerId = (int)$pdo->query("SELECT id FROM users WHERE role = 'owner' ORDER BY id ASC LIMIT 1")->fetchColumn();
            if ($ownerId <= 0) {
                return;
            }

            $classic75Items = [];
            $classicCols = [
                1 => ['B', 1, 15],
                2 => ['I', 16, 30],
                3 => ['N', 31, 45],
                4 => ['G', 46, 60],
                5 => ['O', 61, 75],
            ];
            foreach ($classicCols as $colIdx => [$letter, $start, $end]) {
                for ($n = $start; $n <= $end; $n++) {
                    $classic75Items[] = [
                        'number' => $n,
                        'label' => $letter . '-' . $n,
                        'column' => $colIdx,
                        'imageRef' => "assets/curated/classic-75-ball-bingo/{$letter}{$n}.png",
                    ];
                }
            }

            self::savePack($pdo, $ownerId, [
                'slug' => 'classic-75-ball-bingo',
                'name' => 'Classic 75-Ball Bingo',
                'description' => 'Traditional B-1–O-75 bingo with classic color-matched bingo ball graphics.',
                'accessTier' => 'published',
                'isPublished' => true,
                'defaultColumns' => [
                    'labels' => ['B', 'I', 'N', 'G', 'O'],
                    'fullNames' => ['', '', '', '', ''],
                    'colors' => ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'],
                ],
                'items' => $classic75Items,
            ]);

            $mark = $pdo->prepare(
                "INSERT INTO site_settings (setting_key, setting_value, is_secret)
                 VALUES ('classic_pack_seeded', '1', 0)
                 ON DUPLICATE KEY UPDATE setting_value = '1'"
            );
            $mark->execute();
        } catch (\Throwable $e) {
            error_log('[bingo-studio classic seed] ' . $e->getMessage());
        }
    }

    /**
     * @param array<string, mixed>|bool $userOrIncludeDrafts
     * @return array<int, array<string, mixed>>
     */
    public static function listPacks(PDO $pdo, array|bool $userOrIncludeDrafts = false): array
    {
        self::ensureClassicBingoSeeded($pdo);

        $isAdmin = is_array($userOrIncludeDrafts)
            ? Auth::isAdmin($userOrIncludeDrafts)
            : $userOrIncludeDrafts;
        $userId = is_array($userOrIncludeDrafts) ? (int)($userOrIncludeDrafts['id'] ?? 0) : 0;
        $isPro = !Auth::proTiersEnabled() || (is_array($userOrIncludeDrafts)
            ? Auth::isProUser($userOrIncludeDrafts)
            : $isAdmin);
        $hasStore = class_exists('\\BingoStudioPro\\ProStoreRepo');

        $where = $isAdmin
            ? ''
            : ($hasStore
                ? "WHERE cp.access_tier IN ('published', 'pro', 'licensed')"
                : "WHERE cp.access_tier IN ('published', 'pro')");
        $sql = "
            SELECT
                cp.*,
                (SELECT COUNT(*) FROM catalog_pack_items cpi WHERE cpi.pack_id = cp.id) AS item_count,
                (SELECT COUNT(*) FROM libraries l WHERE l.source_pack_id = cp.id) AS library_count,
                (SELECT COUNT(DISTINCT l.owner_user_id) FROM libraries l WHERE l.source_pack_id = cp.id) AS unique_user_count,
                (SELECT COUNT(*) FROM game_sessions gs INNER JOIN libraries l ON l.id = gs.library_id
                  WHERE l.source_pack_id = cp.id AND gs.status = 'active' AND gs.expires_at > UTC_TIMESTAMP()) AS active_session_count
            FROM catalog_packs cp
            {$where}
            ORDER BY FIELD(cp.access_tier, 'published', 'pro', 'licensed', 'draft'), cp.name ASC
        ";
        $rows = $pdo->query($sql)->fetchAll();
        $out = [];
        foreach ($rows as $r) {
            $colsRaw = !empty($r['default_columns_json']) && is_string($r['default_columns_json'])
                ? json_decode($r['default_columns_json'], true)
                : null;
            $packId = (int)$r['id'];
            $tier = self::normalizeTier((string)($r['access_tier'] ?? ''), !empty($r['is_published']));
            $isOwned = ($tier === 'licensed' && $hasStore && $userId > 0)
                ? (bool)\BingoStudioPro\ProStoreRepo::userOwnsPack($pdo, $userId, $packId)
                : false;
            $canImport = $isAdmin || $tier === 'published' || ($tier === 'pro' && $isPro) || ($tier === 'licensed' && $isOwned);
            $out[] = [
                'id' => $packId,
                'slug' => (string)$r['slug'],
                'name' => (string)$r['name'],
                'description' => (string)($r['description'] ?? ''),
                'defaultColumns' => LibraryValidation::normalizeColumns(is_array($colsRaw) ? $colsRaw : null),
                'accessTier' => $tier,
                'isPublished' => self::isTierPublished($tier),
                'priceCents' => $r['price_cents'] !== null ? (int)$r['price_cents'] : null,
                'proPriceCents' => $r['pro_price_cents'] !== null ? (int)$r['pro_price_cents'] : null,
                'itemCount' => (int)$r['item_count'],
                'libraryCount' => (int)$r['library_count'],
                'importCount' => (int)$r['library_count'],
                'uniqueUserCount' => (int)$r['unique_user_count'],
                'activeSessionCount' => (int)$r['active_session_count'],
                'owned' => $isOwned,
                'canImport' => $canImport,
                'updatedAt' => $r['updated_at'],
            ];
        }
        return $out;
    }

    /**
     * @param array<string, mixed>|null $user
     * @return array<string, mixed>|null
     */
    public static function getPack(PDO $pdo, int $packId, bool $includeDrafts = false, ?array $user = null): ?array
    {
        $hasStore = class_exists('\\BingoStudioPro\\ProStoreRepo');
        $sql = 'SELECT * FROM catalog_packs WHERE id = :id'
            . ($includeDrafts
                ? ''
                : ($hasStore
                    ? " AND access_tier IN ('published', 'pro', 'licensed')"
                    : " AND access_tier IN ('published', 'pro')"))
            . ' LIMIT 1';
        $stmt = $pdo->prepare($sql);
        $stmt->execute([':id' => $packId]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            return null;
        }

        $itStmt = $pdo->prepare('SELECT * FROM catalog_pack_items WHERE pack_id = :pid ORDER BY sort_order ASC, id ASC');
        $itStmt->execute([':pid' => $packId]);
        $items = [];
        foreach ($itStmt->fetchAll() as $r) {
            $items[] = [
                'id' => (int)$r['id'],
                'number' => (int)$r['item_number'],
                'label' => (string)$r['label'],
                'column' => $r['pinned_column'] !== null ? (int)$r['pinned_column'] : null,
                'imageRef' => $r['image_ref'] !== null ? (string)$r['image_ref'] : '',
            ];
        }

        $impStmt = $pdo->prepare('SELECT COUNT(*) AS libs, COUNT(DISTINCT owner_user_id) AS users FROM libraries WHERE source_pack_id = :pid');
        $impStmt->execute([':pid' => $packId]);
        $imp = $impStmt->fetch() ?: [];

        $actStmt = $pdo->prepare(
            "SELECT COUNT(*) FROM game_sessions gs INNER JOIN libraries l ON l.id = gs.library_id
             WHERE l.source_pack_id = :pid AND gs.status = 'active' AND gs.expires_at > UTC_TIMESTAMP()"
        );
        $actStmt->execute([':pid' => $packId]);
        $activeCount = (int)$actStmt->fetchColumn();

        $colsRaw = !empty($row['default_columns_json']) && is_string($row['default_columns_json'])
            ? json_decode($row['default_columns_json'], true)
            : null;

        $tier = self::normalizeTier((string)($row['access_tier'] ?? ''), !empty($row['is_published']));
        $isAdmin = $includeDrafts || ($user !== null && Auth::isAdmin($user));
        $isPro = !Auth::proTiersEnabled() || ($user !== null && Auth::isProUser($user));
        $userId = $user !== null ? (int)($user['id'] ?? 0) : 0;
        $isOwned = ($tier === 'licensed' && $hasStore && $userId > 0)
            ? (bool)\BingoStudioPro\ProStoreRepo::userOwnsPack($pdo, $userId, $packId)
            : false;

        return [
            'id' => (int)$row['id'],
            'slug' => (string)$row['slug'],
            'name' => (string)$row['name'],
            'description' => (string)($row['description'] ?? ''),
            'defaultColumns' => LibraryValidation::normalizeColumns(is_array($colsRaw) ? $colsRaw : null),
            'accessTier' => $tier,
            'isPublished' => self::isTierPublished($tier),
            'priceCents' => $row['price_cents'] !== null ? (int)$row['price_cents'] : null,
            'proPriceCents' => $row['pro_price_cents'] !== null ? (int)$row['pro_price_cents'] : null,
            'itemCount' => count($items),
            'libraryCount' => (int)($imp['libs'] ?? 0),
            'importCount' => (int)($imp['libs'] ?? 0),
            'uniqueUserCount' => (int)($imp['users'] ?? 0),
            'activeSessionCount' => $activeCount,
            'owned' => $isOwned,
            'canImport' => $isAdmin || $tier === 'published' || ($tier === 'pro' && $isPro) || ($tier === 'licensed' && $isOwned),
            'items' => $items,
            'updatedAt' => $row['updated_at'],
        ];
    }

    /**
     * Admin-only: creates or updates a catalog pack directly.
     *
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function savePack(PDO $pdo, int $ownerId, array $body): array
    {
        $packId = isset($body['id']) ? (int)$body['id'] : 0;
        $name = trim((string)($body['name'] ?? ''));
        if ($name === '') {
            Http::json(400, ['ok' => false, 'error' => 'Catalog pack name is required.']);
        }
        $name = mb_substr($name, 0, 160);
        $description = mb_substr(trim((string)($body['description'] ?? '')), 0, 1000);

        $fallbackPub = array_key_exists('isPublished', $body) ? (bool)$body['isPublished'] : false;
        $accessTier = isset($body['accessTier'])
            ? self::normalizeTier((string)$body['accessTier'], $fallbackPub)
            : ($fallbackPub ? 'published' : 'draft');
        $isPublished = self::isTierPublished($accessTier);

        $priceCents = (isset($body['priceCents']) && $body['priceCents'] !== '' && $body['priceCents'] !== null)
            ? max(0, (int)$body['priceCents'])
            : null;
        $proPriceCents = (isset($body['proPriceCents']) && $body['proPriceCents'] !== '' && $body['proPriceCents'] !== null)
            ? max(0, (int)$body['proPriceCents'])
            : null;

        $columns = LibraryValidation::normalizeColumns(is_array($body['defaultColumns'] ?? null) ? $body['defaultColumns'] : null);
        $items = LibraryValidation::normalizeItems(is_array($body['items'] ?? null) ? $body['items'] : [], true);

        if ($isPublished && count($items) < 24) {
            Http::json(400, ['ok' => false, 'error' => 'Published/Pro catalog packs must contain at least 24 items. Save as Draft while building.']);
        }

        $requestedSlug = isset($body['slug']) && is_string($body['slug']) && trim($body['slug']) !== ''
            ? LibraryValidation::slugify($body['slug'], 'pack')
            : LibraryValidation::slugify($name, 'pack');
        $colsJson = json_encode($columns, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);

        $pdo->beginTransaction();
        try {
            if ($packId > 0) {
                $upd = $pdo->prepare(
                    'UPDATE catalog_packs
                     SET name = :name, description = :desc, default_columns_json = :cols,
                         is_published = :pub, access_tier = :tier, price_cents = :pc, pro_price_cents = :ppc
                     WHERE id = :id'
                );
                $upd->execute([
                    ':name' => $name,
                    ':desc' => $description,
                    ':cols' => $colsJson,
                    ':pub' => $isPublished ? 1 : 0,
                    ':tier' => $accessTier,
                    ':pc' => $priceCents,
                    ':ppc' => $proPriceCents,
                    ':id' => $packId,
                ]);
                if ($upd->rowCount() === 0) {
                    $chk = $pdo->prepare('SELECT id FROM catalog_packs WHERE id = :id LIMIT 1');
                    $chk->execute([':id' => $packId]);
                    if ($chk->fetch() === false) {
                        $pdo->rollBack();
                        Http::json(404, ['ok' => false, 'error' => 'Catalog pack not found.']);
                    }
                }
                $pdo->prepare('DELETE FROM catalog_pack_items WHERE pack_id = :pid')->execute([':pid' => $packId]);
            } else {
                $slug = $requestedSlug;
                $cand = $slug;
                for ($n = 2; $n <= 99; $n++) {
                    $chk = $pdo->prepare('SELECT id FROM catalog_packs WHERE slug = :s LIMIT 1');
                    $chk->execute([':s' => $cand]);
                    if ($chk->fetch() === false) {
                        $slug = $cand;
                        break;
                    }
                    $cand = substr($requestedSlug, 0, 72) . '-' . $n;
                }
                $ins = $pdo->prepare(
                    'INSERT INTO catalog_packs (slug, name, description, default_columns_json, is_published, access_tier, price_cents, pro_price_cents, created_by_user_id)
                     VALUES (:slug, :name, :desc, :cols, :pub, :tier, :pc, :ppc, :uid)'
                );
                $ins->execute([
                    ':slug' => $slug,
                    ':name' => $name,
                    ':desc' => $description,
                    ':cols' => $colsJson,
                    ':pub' => $isPublished ? 1 : 0,
                    ':tier' => $accessTier,
                    ':pc' => $priceCents,
                    ':ppc' => $proPriceCents,
                    ':uid' => $ownerId,
                ]);
                $packId = (int)$pdo->lastInsertId();
            }

            $insItem = $pdo->prepare(
                'INSERT INTO catalog_pack_items (pack_id, item_number, label, pinned_column, image_ref, sort_order)
                 VALUES (:pid, :num, :lbl, :col, :img, :ord)'
            );
            foreach ($items as $idx => $it) {
                $insItem->execute([
                    ':pid' => $packId,
                    ':num' => $it['number'],
                    ':lbl' => $it['label'],
                    ':col' => $it['column'],
                    ':img' => $it['imageRef'],
                    ':ord' => $idx + 1,
                ]);
            }

            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        AdminRepo::logAction($pdo, $ownerId, 'catalog_pack_save', null, [
            'packId' => $packId,
            'name' => $name,
            'accessTier' => $accessTier,
            'isPublished' => $isPublished,
            'itemCount' => count($items),
        ]);

        return self::getPack($pdo, $packId, true) ?? [];
    }

    /**
     * @param array<int, mixed> $rawIds
     * @return array<int, int>
     */
    private static function cleanIds(array $rawIds): array
    {
        $ids = [];
        foreach ($rawIds as $v) {
            $n = (int)$v;
            if ($n > 0) {
                $ids[$n] = $n;
            }
        }
        return array_values($ids);
    }

    /**
     * @param array<int, mixed> $rawIds
     * @return array{updatedCount: int, accessTier: string}
     */
    public static function bulkUpdateTier(PDO $pdo, int $adminId, array $rawIds, string $tier): array
    {
        $ids = self::cleanIds($rawIds);
        if (empty($ids)) {
            Http::json(400, ['ok' => false, 'error' => 'Select at least one pack.']);
        }
        $cleanTier = strtolower(trim($tier));
        if (!in_array($cleanTier, ['draft', 'published', 'pro'], true)) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid access tier.']);
        }
        $isPub = self::isTierPublished($cleanTier) ? 1 : 0;

        if ($isPub === 1) {
            $ph = implode(',', array_fill(0, count($ids), '?'));
            $chk = $pdo->prepare(
                "SELECT cp.name, (SELECT COUNT(*) FROM catalog_pack_items cpi WHERE cpi.pack_id = cp.id) AS cnt
                 FROM catalog_packs cp WHERE cp.id IN ($ph)"
            );
            $chk->execute($ids);
            $tooSmall = [];
            foreach ($chk->fetchAll() as $r) {
                if ((int)$r['cnt'] < 24) {
                    $tooSmall[] = (string)$r['name'];
                }
            }
            if (!empty($tooSmall)) {
                Http::json(400, [
                    'ok' => false,
                    'error' => 'Cannot publish pack(s) with fewer than 24 items: ' . implode(', ', $tooSmall),
                ]);
            }
        }

        $ph = implode(',', array_fill(0, count($ids), '?'));
        $params = array_merge([$cleanTier, $isPub], $ids);
        $upd = $pdo->prepare("UPDATE catalog_packs SET access_tier = ?, is_published = ? WHERE id IN ($ph)");
        $upd->execute($params);

        AdminRepo::logAction($pdo, $adminId, 'catalog_bulk_tier', null, [
            'packIds' => $ids,
            'accessTier' => $cleanTier,
            'updatedCount' => $upd->rowCount(),
        ]);

        return ['updatedCount' => $upd->rowCount(), 'accessTier' => $cleanTier];
    }

    /**
     * @param array<int, mixed> $rawIds
     * @return array<string, mixed>
     */
    public static function bulkDeletePreview(PDO $pdo, array $rawIds): array
    {
        $ids = self::cleanIds($rawIds);
        if (empty($ids)) {
            Http::json(400, ['ok' => false, 'error' => 'Select at least one pack.']);
        }
        $ph = implode(',', array_fill(0, count($ids), '?'));
        $stmt = $pdo->prepare(
            "SELECT
                cp.id, cp.name, cp.slug,
                (SELECT COUNT(*) FROM libraries l WHERE l.source_pack_id = cp.id) AS library_count,
                (SELECT COUNT(DISTINCT l.owner_user_id) FROM libraries l WHERE l.source_pack_id = cp.id) AS unique_user_count,
                (SELECT COUNT(*) FROM game_sessions gs INNER JOIN libraries l ON l.id = gs.library_id
                  WHERE l.source_pack_id = cp.id AND gs.status = 'active' AND gs.expires_at > UTC_TIMESTAMP()) AS active_session_count
             FROM catalog_packs cp
             WHERE cp.id IN ($ph)
             ORDER BY cp.name ASC"
        );
        $stmt->execute($ids);

        $packs = [];
        $totalLibs = 0;
        $totalActive = 0;
        foreach ($stmt->fetchAll() as $r) {
            $lc = (int)$r['library_count'];
            $ac = (int)$r['active_session_count'];
            $totalLibs += $lc;
            $totalActive += $ac;
            $packs[] = [
                'id' => (int)$r['id'],
                'name' => (string)$r['name'],
                'slug' => (string)$r['slug'],
                'uniqueUserCount' => (int)$r['unique_user_count'],
                'libraryCount' => $lc,
                'activeSessionCount' => $ac,
            ];
        }

        return [
            'packCount' => count($packs),
            'affectedLibraryCount' => $totalLibs,
            'affectedActiveSessionCount' => $totalActive,
            'packs' => $packs,
        ];
    }

    /**
     * Permanently deletes packs, ends active sessions on imported libraries, deletes those libraries,
     * and purges assets/curated/{slug}/ directories safely.
     *
     * @param array<int, mixed> $rawIds
     * @return array{deletedPacks: int, deletedLibraries: int, endedSessions: int}
     */
    public static function bulkDeletePacks(PDO $pdo, int $adminId, array $rawIds): array
    {
        $ids = self::cleanIds($rawIds);
        if (empty($ids)) {
            Http::json(400, ['ok' => false, 'error' => 'Select at least one pack.']);
        }
        $ph = implode(',', array_fill(0, count($ids), '?'));

        $slugStmt = $pdo->prepare("SELECT id, name, slug FROM catalog_packs WHERE id IN ($ph)");
        $slugStmt->execute($ids);
        $targets = $slugStmt->fetchAll();
        if (empty($targets)) {
            Http::json(404, ['ok' => false, 'error' => 'No matching catalog packs found.']);
        }

        $sessStmt = $pdo->prepare(
            "SELECT gs.id, gs.code
             FROM game_sessions gs
             INNER JOIN libraries l ON l.id = gs.library_id
             WHERE l.source_pack_id IN ($ph) AND gs.status = 'active'"
        );
        $sessStmt->execute($ids);
        $activeSessions = $sessStmt->fetchAll();

        $pdo->beginTransaction();
        try {
            $endedSessions = 0;
            if (!empty($activeSessions)) {
                $sessIds = array_map(static fn (array $r): int => (int)$r['id'], $activeSessions);
                $sph = implode(',', array_fill(0, count($sessIds), '?'));
                $pdo->prepare("UPDATE game_sessions SET status = 'ended' WHERE id IN ($sph)")->execute($sessIds);
                $endedSessions = count($activeSessions);
            }

            $delLibs = $pdo->prepare("DELETE FROM libraries WHERE source_pack_id IN ($ph)");
            $delLibs->execute($ids);
            $deletedLibraries = $delLibs->rowCount();

            $delPacks = $pdo->prepare("DELETE FROM catalog_packs WHERE id IN ($ph)");
            $delPacks->execute($ids);
            $deletedPacks = $delPacks->rowCount();

            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        foreach ($activeSessions as $s) {
            $code = (string)$s['code'];
            SessionRepo::deleteLiveHeartbeat($code);
            SessionRepo::markDisplayEnded($code);
        }

        foreach ($targets as $t) {
            self::safeDeleteCuratedSlugDir((string)$t['slug']);
        }

        AdminRepo::logAction($pdo, $adminId, 'catalog_bulk_delete', null, [
            'packIds' => $ids,
            'deletedPacks' => $deletedPacks,
            'deletedLibraries' => $deletedLibraries,
            'endedSessions' => $endedSessions,
        ]);

        return [
            'deletedPacks' => $deletedPacks,
            'deletedLibraries' => $deletedLibraries,
            'endedSessions' => $endedSessions,
        ];
    }

    public static function deletePack(PDO $pdo, int $ownerId, int $packId): void
    {
        self::bulkDeletePacks($pdo, $ownerId, [$packId]);
    }

    /**
     * Imports a catalog pack into a user-owned playable/printable Library,
     * enforcing access_tier (published / pro / draft).
     *
     * @param array<string, mixed> $user
     * @return array<string, mixed>
     */
    public static function importToUserLibrary(PDO $pdo, array $user, int $packId, bool $hasFreeSpace = true, ?string $customName = null, ?string $themeId = null): array
    {
        $userId = (int)$user['id'];
        $isAdmin = Auth::isAdmin($user);
        $isPro = !Auth::proTiersEnabled() || Auth::isProUser($user);
        LibraryRepo::assertQuota($pdo, $user);

        $pack = self::getPack($pdo, $packId, true, $user);
        if ($pack === null) {
            Http::json(404, ['ok' => false, 'error' => 'Catalog pack not found.']);
        }

        $tier = (string)($pack['accessTier'] ?? 'published');
        if (!$isAdmin) {
            if ($tier === 'draft') {
                Http::json(403, ['ok' => false, 'error' => 'This catalog pack is not available for import.']);
            }
            if ($tier === 'licensed') {
                $ownsLicensed = class_exists('\\BingoStudioPro\\ProStoreRepo')
                    && (bool)\BingoStudioPro\ProStoreRepo::userOwnsPack($pdo, $userId, $packId);
                if (!$ownsLicensed) {
                    Http::json(403, ['ok' => false, 'error' => 'Purchase this licensed pack in the Store to import it.']);
                }
            }
            if ($tier === 'pro' && !$isPro) {
                Http::json(403, ['ok' => false, 'error' => 'This is a Pro pack. Upgrade to Pro to import it.']);
            }
        }

        $libName = trim((string)($customName ?? ''));
        if ($libName === '') {
            $libName = $pack['name'];
        }
        $libName = mb_substr($libName, 0, 160);

        $items = [];
        $hasExternal = false;
        $hasCurated = false;
        foreach ($pack['items'] as $it) {
            $img = $it['imageRef'] !== '' ? (string)$it['imageRef'] : null;
            if ($img !== null) {
                if (preg_match('/^https:\/\//i', $img)) {
                    $hasExternal = true;
                } else {
                    $hasCurated = true;
                }
            }
            $items[] = [
                'number' => (int)$it['number'],
                'label' => (string)$it['label'],
                'column' => $it['column'],
                'imageRef' => $img,
            ];
        }
        $imageMode = $hasExternal ? 'external_url' : ($hasCurated ? 'curated' : 'text_only');
        $fingerprint = LibraryValidation::computeFingerprint($items, $hasFreeSpace);

        $template = [];
        if ($themeId !== null && preg_match('/^[a-z0-9_-]{2,40}$/', $themeId)) {
            $template['themeId'] = $themeId;
        }
        $template['headerTitle'] = strtoupper($libName);
        $template['freeSpace'] = $hasFreeSpace;

        $baseSlug = LibraryValidation::slugify($libName, 'library');
        $slug = $baseSlug;
        for ($n = 2; $n <= 99; $n++) {
            $chk = $pdo->prepare('SELECT id FROM libraries WHERE owner_user_id = :uid AND slug = :s LIMIT 1');
            $chk->execute([':uid' => $userId, ':s' => $slug]);
            if ($chk->fetch() === false) {
                break;
            }
            $slug = substr($baseSlug, 0, 72) . '-' . $n;
        }

        $pdo->beginTransaction();
        try {
            $ins = $pdo->prepare(
                'INSERT INTO libraries (owner_user_id, source_pack_id, slug, name, image_mode, has_free_space, columns_json, template_json, fingerprint)
                 VALUES (:uid, :pid, :slug, :name, :mode, :free, :cols, :tpl, :fp)'
            );
            $ins->execute([
                ':uid' => $userId,
                ':pid' => $packId,
                ':slug' => $slug,
                ':name' => $libName,
                ':mode' => $imageMode,
                ':free' => $hasFreeSpace ? 1 : 0,
                ':cols' => json_encode($pack['defaultColumns'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                ':tpl' => json_encode($template, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                ':fp' => $fingerprint,
            ]);
            $newLibId = (int)$pdo->lastInsertId();

            $insItem = $pdo->prepare(
                'INSERT INTO library_items (library_id, item_number, label, pinned_column, image_ref, sort_order)
                 VALUES (:lid, :num, :lbl, :col, :img, :ord)'
            );
            foreach ($items as $idx => $it) {
                $insItem->execute([
                    ':lid' => $newLibId,
                    ':num' => $it['number'],
                    ':lbl' => $it['label'],
                    ':col' => $it['column'],
                    ':img' => $it['imageRef'],
                    ':ord' => $idx + 1,
                ]);
            }

            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        $lib = LibraryRepo::getForUser($pdo, $userId, $newLibId);
        if ($lib === null) {
            throw new \RuntimeException('Failed to load imported library.');
        }
        return $lib;
    }

    /**
     * Exports one or more catalog packs to a temporary .zip archive (or dry-run size estimate).
     *
     * @param array<int, mixed> $rawIds
     * @return array{zipPath?: string, filename?: string, totalBytes: int, packCount: int}
     */
    public static function exportPacksZip(PDO $pdo, array $rawIds, bool $dryRun = false): array
    {
        $ids = self::cleanIds($rawIds);
        if (empty($ids)) {
            Http::json(400, ['ok' => false, 'error' => 'Select at least one pack to export.']);
        }
        if (!$dryRun && !class_exists('ZipArchive')) {
            Http::json(500, ['ok' => false, 'error' => 'PHP ZipArchive extension is not available on this server.']);
        }

        $packs = [];
        $totalBytes = 0;
        $webRoot = CuratedMedia::webRoot();
        foreach ($ids as $id) {
            $p = self::getPack($pdo, $id, true);
            if ($p === null) {
                continue;
            }
            $packs[] = $p;
            $seen = [];
            foreach ($p['items'] as $it) {
                $ref = (string)($it['imageRef'] ?? '');
                if ($ref === '' || preg_match('/^https:\/\//i', $ref) || isset($seen[$ref])) {
                    continue;
                }
                $seen[$ref] = true;
                $full = $webRoot . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, ltrim($ref, '/'));
                if (is_file($full)) {
                    $totalBytes += (int)@filesize($full);
                }
            }
        }

        if (empty($packs)) {
            Http::json(404, ['ok' => false, 'error' => 'No matching catalog packs found.']);
        }

        if ($dryRun) {
            return [
                'packCount' => count($packs),
                'totalBytes' => $totalBytes,
            ];
        }

        $tmpZip = tempnam(sys_get_temp_dir(), 'bs_export_');
        if ($tmpZip === false) {
            Http::json(500, ['ok' => false, 'error' => 'Could not create temporary export file.']);
        }
        $zip = new ZipArchive();
        if ($zip->open($tmpZip, ZipArchive::OVERWRITE | ZipArchive::CREATE) !== true) {
            @unlink($tmpZip);
            Http::json(500, ['ok' => false, 'error' => 'Could not initialize zip archive.']);
        }

        $single = count($packs) === 1;
        foreach ($packs as $p) {
            $prefix = $single ? '' : ($p['slug'] . '/');
            $manifest = [
                'schemaVersion' => 1,
                'slug' => $p['slug'],
                'name' => $p['name'],
                'description' => $p['description'],
                'accessTier' => $p['accessTier'],
                'priceCents' => $p['priceCents'],
                'proPriceCents' => $p['proPriceCents'],
                'defaultColumns' => $p['defaultColumns'],
            ];
            $zip->addFromString(
                $prefix . 'manifest.json',
                (string)json_encode($manifest, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE)
            );

            $csvLines = ['number,label,image,column'];
            $addedImgs = [];
            foreach ($p['items'] as $it) {
                $ref = (string)($it['imageRef'] ?? '');
                $csvImg = '';
                if ($ref !== '') {
                    if (preg_match('/^https:\/\//i', $ref)) {
                        $csvImg = $ref;
                    } else {
                        $basename = basename($ref);
                        $full = $webRoot . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, ltrim($ref, '/'));
                        if (is_file($full)) {
                            $csvImg = 'images/' . $basename;
                            $zipImgPath = $prefix . 'images/' . $basename;
                            if (!isset($addedImgs[$zipImgPath])) {
                                $addedImgs[$zipImgPath] = true;
                                $zip->addFile($full, $zipImgPath);
                            }
                        }
                    }
                }
                $csvLabel = '"' . str_replace('"', '""', (string)$it['label']) . '"';
                $csvLines[] = ((int)$it['number']) . ',' . $csvLabel . ',' . $csvImg . ',' . ($it['column'] !== null ? (int)$it['column'] : '');
            }
            $zip->addFromString($prefix . 'items.csv', implode("\n", $csvLines) . "\n");
        }

        $zip->close();
        $filename = $single ? ($packs[0]['slug'] . '.zip') : 'bingo-packs-export.zip';
        return [
            'zipPath' => $tmpZip,
            'filename' => $filename,
            'packCount' => count($packs),
            'totalBytes' => (int)@filesize($tmpZip),
        ];
    }

    /**
     * Safely extracts a zip into $destDir enforcing Zip-Slip and extension allowlists.
     */
    private static function extractZipSafely(string $zipPath, string $destDir, bool $allowNestedZip = true): void
    {
        $zip = new ZipArchive();
        if ($zip->open($zipPath) !== true) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid or corrupted .zip archive.']);
        }
        try {
            if ($zip->numFiles > self::MAX_ZIP_ENTRIES) {
                Http::json(400, ['ok' => false, 'error' => 'Archive contains too many entries (max ' . self::MAX_ZIP_ENTRIES . ').']);
            }
            $totalUncompressed = 0;
            $allowed = $allowNestedZip ? array_merge(self::ZIP_ALLOWED_EXT, ['zip']) : self::ZIP_ALLOWED_EXT;

            for ($i = 0; $i < $zip->numFiles; $i++) {
                $stat = $zip->statIndex($i);
                if (!is_array($stat)) {
                    continue;
                }
                $name = str_replace('\\', '/', (string)$stat['name']);
                if ($name === '' || str_ends_with($name, '/')) {
                    continue;
                }
                if (str_starts_with($name, '/') || str_contains($name, '..') || str_contains($name, "\0") || preg_match('/^[a-zA-Z]:/', $name)) {
                    Http::json(400, ['ok' => false, 'error' => 'Rejected unsafe path in archive: ' . $name]);
                }
                $base = basename($name);
                if (str_starts_with($base, '.') || str_starts_with($name, '__MACOSX/')) {
                    continue;
                }
                $ext = strtolower(pathinfo($name, PATHINFO_EXTENSION));
                if (!in_array($ext, $allowed, true)) {
                    continue;
                }
                $totalUncompressed += (int)($stat['size'] ?? 0);
                if ($totalUncompressed > self::MAX_ZIP_UNCOMPRESSED_BYTES) {
                    Http::json(400, ['ok' => false, 'error' => 'Archive exceeds maximum uncompressed size limit.']);
                }

                $target = $destDir . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $name);
                $parent = dirname($target);
                if (!is_dir($parent)) {
                    @mkdir($parent, 0755, true);
                }
                $stream = $zip->getStream((string)$stat['name']);
                if ($stream === false) {
                    continue;
                }
                $out = @fopen($target, 'wb');
                if ($out !== false) {
                    stream_copy_to_stream($stream, $out);
                    fclose($out);
                }
                fclose($stream);
            }
        } finally {
            $zip->close();
        }
    }

    /**
     * Parses items.csv inside a staged pack directory.
     *
     * @return array<int, array{number: int, label: string, image: string, column: int|null}>
     */
    private static function parsePackCsv(string $csvPath): array
    {
        if (!is_file($csvPath)) {
            return [];
        }
        $fh = @fopen($csvPath, 'rb');
        if ($fh === false) {
            return [];
        }
        $rows = [];
        $rowIdx = 0;
        while (($cols = fgetcsv($fh, 0, ',', '"', '')) !== false) {
            $rowIdx++;
            if ($rowIdx === 1) {
                $first = trim((string)($cols[0] ?? ''));
                if ($first !== '' && !is_numeric($first)) {
                    continue; // header row
                }
            }
            $num = isset($cols[0]) ? (int)trim((string)$cols[0]) : 0;
            $label = isset($cols[1]) ? trim((string)$cols[1]) : '';
            if ($label === '') {
                continue;
            }
            $img = isset($cols[2]) ? trim((string)$cols[2]) : '';
            $colRaw = isset($cols[3]) ? trim((string)$cols[3]) : '';
            $col = ($colRaw !== '' && is_numeric($colRaw)) ? (int)$colRaw : null;
            if ($col !== null && ($col < 1 || $col > 5)) {
                $col = null;
            }
            $rows[] = [
                'number' => $num > 0 ? $num : (count($rows) + 1),
                'label' => $label,
                'image' => $img,
                'column' => $col,
            ];
        }
        fclose($fh);
        return $rows;
    }

    /**
     * Imports a .zip archive containing 1 pack, multiple pack subdirectories, or nested .zip archives.
     *
     * @param array<string, mixed> $fileInfo
     * @return array<string, mixed>
     */
    public static function importPacksZip(PDO $pdo, int $adminId, array $fileInfo, string $conflictMode = 'ask'): array
    {
        if (!class_exists('ZipArchive')) {
            Http::json(500, ['ok' => false, 'error' => 'PHP ZipArchive extension is not available on this server.']);
        }
        $err = (int)($fileInfo['error'] ?? UPLOAD_ERR_NO_FILE);
        $tmpName = (string)($fileInfo['tmp_name'] ?? '');
        if ($err !== UPLOAD_ERR_OK || $tmpName === '' || !is_uploaded_file($tmpName)) {
            $msg = match ($err) {
                UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE => 'Archive exceeds the server PHP upload limit.',
                UPLOAD_ERR_NO_FILE => 'No .zip archive was uploaded.',
                default => 'Upload failed (error code ' . $err . ').',
            };
            Http::json(400, ['ok' => false, 'error' => $msg]);
        }

        $mode = in_array($conflictMode, ['ask', 'overwrite', 'copy', 'skip'], true) ? $conflictMode : 'ask';
        $base = CuratedMedia::curatedBaseDir();
        if (!is_dir($base)) {
            @mkdir($base, 0755, true);
        }
        $stagingDir = $base . DIRECTORY_SEPARATOR . '.tmp_' . bin2hex(random_bytes(8));
        if (!@mkdir($stagingDir, 0755, true)) {
            Http::json(500, ['ok' => false, 'error' => 'Could not create staging directory.']);
        }

        try {
            self::extractZipSafely($tmpName, $stagingDir, true);

            // Expand any nested .zip archives into their own subdirectories
            $it = new \RecursiveIteratorIterator(
                new \RecursiveDirectoryIterator($stagingDir, \FilesystemIterator::SKIP_DOTS)
            );
            $nestedZips = [];
            foreach ($it as $f) {
                if ($f->isFile() && strtolower($f->getExtension()) === 'zip') {
                    $nestedZips[] = $f->getPathname();
                }
            }
            foreach ($nestedZips as $nz) {
                $sub = $stagingDir . DIRECTORY_SEPARATOR . 'nested_' . bin2hex(random_bytes(4));
                @mkdir($sub, 0755, true);
                self::extractZipSafely($nz, $sub, false);
                @unlink($nz);
            }

            // Discover all manifest.json pack roots
            $packDirs = [];
            if (is_file($stagingDir . DIRECTORY_SEPARATOR . 'manifest.json')) {
                $packDirs[] = $stagingDir;
            } else {
                $it2 = new \RecursiveIteratorIterator(
                    new \RecursiveDirectoryIterator($stagingDir, \FilesystemIterator::SKIP_DOTS)
                );
                foreach ($it2 as $f) {
                    if ($f->isFile() && strtolower($f->getFilename()) === 'manifest.json') {
                        $packDirs[] = $f->getPath();
                    }
                }
            }

            if (empty($packDirs)) {
                Http::json(400, ['ok' => false, 'error' => 'No valid pack (manifest.json) found in archive.']);
            }

            $parsedPacks = [];
            $conflicts = [];
            foreach ($packDirs as $pd) {
                $rawManifest = @file_get_contents($pd . DIRECTORY_SEPARATOR . 'manifest.json');
                $manifest = is_string($rawManifest) ? json_decode($rawManifest, true) : null;
                if (!is_array($manifest)) {
                    Http::json(400, ['ok' => false, 'error' => 'Invalid JSON in manifest.json.']);
                }
                $name = trim((string)($manifest['name'] ?? ''));
                if ($name === '') {
                    Http::json(400, ['ok' => false, 'error' => 'Pack manifest.json is missing required field "name".']);
                }
                $slug = LibraryValidation::slugify((string)($manifest['slug'] ?? $name), 'pack');
                $parsedPacks[] = [
                    'dir' => $pd,
                    'slug' => $slug,
                    'name' => $name,
                    'manifest' => $manifest,
                ];

                $chk = $pdo->prepare(
                    'SELECT cp.id, cp.name,
                            (SELECT COUNT(DISTINCT l.owner_user_id) FROM libraries l WHERE l.source_pack_id = cp.id) AS unique_users
                     FROM catalog_packs cp WHERE cp.slug = :s LIMIT 1'
                );
                $chk->execute([':s' => $slug]);
                $ex = $chk->fetch();
                if (is_array($ex)) {
                    $conflicts[] = [
                        'slug' => $slug,
                        'name' => $name,
                        'existingName' => (string)$ex['name'],
                        'uniqueUserCount' => (int)$ex['unique_users'],
                    ];
                }
            }

            if ($mode === 'ask' && !empty($conflicts)) {
                return [
                    'ok' => false,
                    'httpStatus' => 409,
                    'needsConflictResolution' => true,
                    'conflicts' => $conflicts,
                ];
            }

            $imported = [];
            $skipped = [];
            foreach ($parsedPacks as $pp) {
                $pd = $pp['dir'];
                $slug = $pp['slug'];
                $manifest = $pp['manifest'];

                $chk = $pdo->prepare('SELECT id FROM catalog_packs WHERE slug = :s LIMIT 1');
                $chk->execute([':s' => $slug]);
                $existingRow = $chk->fetch();
                $existingId = is_array($existingRow) ? (int)$existingRow['id'] : 0;

                $finalSlug = $slug;
                $finalName = $pp['name'];
                $targetPackId = 0;

                if ($existingId > 0) {
                    if ($mode === 'skip') {
                        $skipped[] = $slug;
                        continue;
                    }
                    if ($mode === 'overwrite') {
                        $targetPackId = $existingId;
                    } else {
                        // copy
                        for ($n = 2; $n <= 99; $n++) {
                            $cand = substr($slug, 0, 70) . '-copy-' . $n;
                            $c2 = $pdo->prepare('SELECT id FROM catalog_packs WHERE slug = :s LIMIT 1');
                            $c2->execute([':s' => $cand]);
                            if ($c2->fetch() === false) {
                                $finalSlug = $cand;
                                $finalName = $pp['name'] . ' (Copy)';
                                break;
                            }
                        }
                    }
                }

                // Move/copy staged images into assets/curated/{finalSlug}/
                $destImgDir = CuratedMedia::ensureCuratedDir($finalSlug);
                $srcImgDir = $pd . DIRECTORY_SEPARATOR . 'images';
                $movedFiles = [];
                if (is_dir($srcImgDir)) {
                    foreach (@scandir($srcImgDir) ?: [] as $fn) {
                        if ($fn === '.' || $fn === '..') {
                            continue;
                        }
                        $ext = strtolower(pathinfo($fn, PATHINFO_EXTENSION));
                        if (!in_array($ext, ['png', 'jpg', 'jpeg', 'webp'], true)) {
                            continue;
                        }
                        $srcFile = $srcImgDir . DIRECTORY_SEPARATOR . $fn;
                        if (!is_file($srcFile)) {
                            continue;
                        }
                        $safeFn = preg_replace('/[^a-zA-Z0-9._-]+/', '-', $fn) ?? $fn;
                        @copy($srcFile, $destImgDir . DIRECTORY_SEPARATOR . $safeFn);
                        @chmod($destImgDir . DIRECTORY_SEPARATOR . $safeFn, 0644);
                        $movedFiles[strtolower($fn)] = 'assets/curated/' . $finalSlug . '/' . $safeFn;
                        $movedFiles[strtolower($safeFn)] = 'assets/curated/' . $finalSlug . '/' . $safeFn;
                    }
                }

                $csvRows = self::parsePackCsv($pd . DIRECTORY_SEPARATOR . 'items.csv');
                $items = [];
                foreach ($csvRows as $r) {
                    $imgRef = '';
                    $rawImg = $r['image'];
                    if ($rawImg !== '') {
                        if (preg_match('/^https:\/\//i', $rawImg)) {
                            $imgRef = $rawImg;
                        } else {
                            $key = strtolower(basename(str_replace('\\', '/', $rawImg)));
                            if (isset($movedFiles[$key])) {
                                $imgRef = $movedFiles[$key];
                            }
                        }
                    }
                    $items[] = [
                        'number' => $r['number'],
                        'label' => $r['label'],
                        'column' => $r['column'],
                        'imageRef' => $imgRef,
                    ];
                }

                $tier = self::normalizeTier((string)($manifest['accessTier'] ?? 'draft'), false);
                if (self::isTierPublished($tier) && count($items) < 24) {
                    $tier = 'draft';
                }

                $saved = self::savePack($pdo, $adminId, [
                    'id' => $targetPackId > 0 ? $targetPackId : 0,
                    'slug' => $finalSlug,
                    'name' => $finalName,
                    'description' => (string)($manifest['description'] ?? ''),
                    'accessTier' => $tier,
                    'priceCents' => $manifest['priceCents'] ?? null,
                    'proPriceCents' => $manifest['proPriceCents'] ?? null,
                    'defaultColumns' => is_array($manifest['defaultColumns'] ?? null) ? $manifest['defaultColumns'] : null,
                    'items' => $items,
                ]);
                $imported[] = [
                    'id' => $saved['id'],
                    'slug' => $saved['slug'],
                    'name' => $saved['name'],
                    'itemCount' => $saved['itemCount'],
                    'accessTier' => $saved['accessTier'],
                ];
            }

            AdminRepo::logAction($pdo, $adminId, 'catalog_import_zip', null, [
                'conflictMode' => $mode,
                'importedCount' => count($imported),
                'skippedCount' => count($skipped),
            ]);

            return [
                'ok' => true,
                'imported' => $imported,
                'skipped' => $skipped,
            ];
        } finally {
            self::rrmdir($stagingDir);
        }
    }
}
