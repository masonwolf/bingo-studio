<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;

/**
 * Shared Catalog Packs (owner-curated blueprints in catalog_packs + catalog_pack_items).
 * Packs have NO has_free_space, NO template, and NO paper seeds.
 * Importing a pack instantiates an isolated user-owned row in libraries + library_items.
 */
final class CatalogRepo
{
    /**
     * @return array<int, array<string, mixed>>
     */
    public static function listPacks(PDO $pdo, bool $includeDrafts = false): array
    {
        $where = $includeDrafts ? '' : 'WHERE cp.is_published = 1';
        $sql = "
            SELECT
                cp.*,
                (SELECT COUNT(*) FROM catalog_pack_items cpi WHERE cpi.pack_id = cp.id) AS item_count,
                (SELECT COUNT(*) FROM libraries l WHERE l.source_pack_id = cp.id) AS import_count
            FROM catalog_packs cp
            {$where}
            ORDER BY cp.is_published DESC, cp.name ASC
        ";
        $rows = $pdo->query($sql)->fetchAll();
        $out = [];
        foreach ($rows as $r) {
            $colsRaw = !empty($r['default_columns_json']) && is_string($r['default_columns_json'])
                ? json_decode($r['default_columns_json'], true)
                : null;
            $out[] = [
                'id' => (int)$r['id'],
                'slug' => (string)$r['slug'],
                'name' => (string)$r['name'],
                'description' => (string)($r['description'] ?? ''),
                'defaultColumns' => LibraryValidation::normalizeColumns(is_array($colsRaw) ? $colsRaw : null),
                'isPublished' => !empty($r['is_published']),
                'itemCount' => (int)$r['item_count'],
                'importCount' => (int)$r['import_count'],
                'updatedAt' => $r['updated_at'],
            ];
        }
        return $out;
    }

    /**
     * @return array<string, mixed>|null
     */
    public static function getPack(PDO $pdo, int $packId, bool $includeDrafts = false): ?array
    {
        $sql = 'SELECT * FROM catalog_packs WHERE id = :id' . ($includeDrafts ? '' : ' AND is_published = 1') . ' LIMIT 1';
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

        $impStmt = $pdo->prepare('SELECT COUNT(*) FROM libraries WHERE source_pack_id = :pid');
        $impStmt->execute([':pid' => $packId]);
        $importCount = (int)$impStmt->fetchColumn();

        $colsRaw = !empty($row['default_columns_json']) && is_string($row['default_columns_json'])
            ? json_decode($row['default_columns_json'], true)
            : null;

        return [
            'id' => (int)$row['id'],
            'slug' => (string)$row['slug'],
            'name' => (string)$row['name'],
            'description' => (string)($row['description'] ?? ''),
            'defaultColumns' => LibraryValidation::normalizeColumns(is_array($colsRaw) ? $colsRaw : null),
            'isPublished' => !empty($row['is_published']),
            'itemCount' => count($items),
            'importCount' => $importCount,
            'items' => $items,
            'updatedAt' => $row['updated_at'],
        ];
    }

    /**
     * Owner-only: creates or updates a catalog pack directly.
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
        $isPublished = array_key_exists('isPublished', $body) ? (bool)$body['isPublished'] : true;
        $columns = LibraryValidation::normalizeColumns(is_array($body['defaultColumns'] ?? null) ? $body['defaultColumns'] : null);
        $items = LibraryValidation::normalizeItems(is_array($body['items'] ?? null) ? $body['items'] : [], true);

        if ($isPublished && count($items) < 24) {
            Http::json(400, ['ok' => false, 'error' => 'Published catalog packs must contain at least 24 items. Save as Draft while building.']);
        }

        $slug = LibraryValidation::slugify($name, 'pack');
        $colsJson = json_encode($columns, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);

        $pdo->beginTransaction();
        try {
            if ($packId > 0) {
                $upd = $pdo->prepare(
                    'UPDATE catalog_packs
                     SET name = :name, description = :desc, default_columns_json = :cols, is_published = :pub
                     WHERE id = :id'
                );
                $upd->execute([
                    ':name' => $name,
                    ':desc' => $description,
                    ':cols' => $colsJson,
                    ':pub' => $isPublished ? 1 : 0,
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
                // Ensure unique slug
                $cand = $slug;
                for ($n = 2; $n <= 99; $n++) {
                    $chk = $pdo->prepare('SELECT id FROM catalog_packs WHERE slug = :s LIMIT 1');
                    $chk->execute([':s' => $cand]);
                    if ($chk->fetch() === false) {
                        $slug = $cand;
                        break;
                    }
                    $cand = substr($slug, 0, 72) . '-' . $n;
                }
                $ins = $pdo->prepare(
                    'INSERT INTO catalog_packs (slug, name, description, default_columns_json, is_published, created_by_user_id)
                     VALUES (:slug, :name, :desc, :cols, :pub, :uid)'
                );
                $ins->execute([
                    ':slug' => $slug,
                    ':name' => $name,
                    ':desc' => $description,
                    ':cols' => $colsJson,
                    ':pub' => $isPublished ? 1 : 0,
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
            'isPublished' => $isPublished,
            'itemCount' => count($items),
        ]);

        return self::getPack($pdo, $packId, true) ?? [];
    }

    public static function deletePack(PDO $pdo, int $ownerId, int $packId): void
    {
        $sel = $pdo->prepare('SELECT id, name FROM catalog_packs WHERE id = :id LIMIT 1');
        $sel->execute([':id' => $packId]);
        $row = $sel->fetch();
        if (!is_array($row)) {
            Http::json(404, ['ok' => false, 'error' => 'Catalog pack not found.']);
        }
        $pdo->prepare('DELETE FROM catalog_packs WHERE id = :id')->execute([':id' => $packId]);
        AdminRepo::logAction($pdo, $ownerId, 'catalog_pack_delete', null, [
            'packId' => $packId,
            'name' => (string)$row['name'],
        ]);
    }

    /**
     * Imports a published Shared Catalog Pack into a user-owned playable/printable Library,
     * letting the user pick hasFreeSpace and an optional custom name/theme.
     *
     * @param array<string, mixed> $user
     * @return array<string, mixed>
     */
    public static function importToUserLibrary(PDO $pdo, array $user, int $packId, bool $hasFreeSpace, ?string $customName = null, ?string $themeId = null): array
    {
        $userId = (int)$user['id'];
        $isOwner = ($user['role'] ?? 'user') === 'owner';
        LibraryRepo::assertQuota($pdo, $user);

        $pack = self::getPack($pdo, $packId, $isOwner);
        if ($pack === null) {
            Http::json(404, ['ok' => false, 'error' => 'Catalog pack not found or not published.']);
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

        // Unique slug per user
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
     * Owner-only helper: seeds starter Shared Catalog Packs if not already present.
     *
     * @return array<int, string> Names of created packs
     */
    public static function seedStarterPacks(PDO $pdo, int $ownerId): array
    {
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

        $starters = [
            [
                'slug' => 'classic-75-ball-bingo',
                'name' => 'Classic 75-Ball Bingo',
                'description' => 'Traditional B-1–O-75 bingo with classic color-matched bingo ball graphics.',
                'defaultColumns' => [
                    'labels' => ['B', 'I', 'N', 'G', 'O'],
                    'fullNames' => ['', '', '', '', ''],
                    'colors' => ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'],
                ],
                'items' => $classic75Items,
            ],
            [
                'slug' => 'world-geography',
                'name' => 'World Geography',
                'description' => 'Famous lakes, rivers, iconic bridges, islands, and waterfalls — grouped into 5 themed columns.',
                'defaultColumns' => [
                    'labels' => ['LAK', 'RIV', 'BRG', 'ISL', 'WTR'],
                    'fullNames' => ['Famous Lakes', 'Great Rivers', 'Iconic Bridges', 'Famous Islands', 'Waterfalls'],
                    'colors' => ['#93c5fd', '#67e8f9', '#fdba74', '#86efac', '#c4b5fd'],
                ],
                'items' => [
                    ['number' => 1, 'label' => 'Lake Tahoe', 'column' => 1],
                    ['number' => 2, 'label' => 'Lake Como', 'column' => 1],
                    ['number' => 3, 'label' => 'Crater Lake', 'column' => 1],
                    ['number' => 4, 'label' => 'Lake Baikal', 'column' => 1],
                    ['number' => 5, 'label' => 'Lake Victoria', 'column' => 1],
                    ['number' => 6, 'label' => 'Lake Superior', 'column' => 1],
                    ['number' => 7, 'label' => 'Lake Titicaca', 'column' => 1],
                    ['number' => 8, 'label' => 'Loch Ness', 'column' => 1],
                    ['number' => 9, 'label' => 'Lake Louise', 'column' => 1],
                    ['number' => 10, 'label' => 'Lake Geneva', 'column' => 1],
                    ['number' => 11, 'label' => 'Amazon River', 'column' => 2],
                    ['number' => 12, 'label' => 'Nile River', 'column' => 2],
                    ['number' => 13, 'label' => 'Danube River', 'column' => 2],
                    ['number' => 14, 'label' => 'Mississippi River', 'column' => 2],
                    ['number' => 15, 'label' => 'Mekong River', 'column' => 2],
                    ['number' => 16, 'label' => 'River Thames', 'column' => 2],
                    ['number' => 17, 'label' => 'Colorado River', 'column' => 2],
                    ['number' => 18, 'label' => 'Seine River', 'column' => 2],
                    ['number' => 19, 'label' => 'Rhine River', 'column' => 2],
                    ['number' => 20, 'label' => 'Yangtze River', 'column' => 2],
                    ['number' => 21, 'label' => 'Golden Gate Bridge', 'column' => 3],
                    ['number' => 22, 'label' => 'Tower Bridge', 'column' => 3],
                    ['number' => 23, 'label' => 'Brooklyn Bridge', 'column' => 3],
                    ['number' => 24, 'label' => 'Sydney Harbour Bridge', 'column' => 3],
                    ['number' => 25, 'label' => 'Ponte Vecchio', 'column' => 3],
                    ['number' => 26, 'label' => 'Charles Bridge', 'column' => 3],
                    ['number' => 27, 'label' => 'Millau Viaduct', 'column' => 3],
                    ['number' => 28, 'label' => 'Rialto Bridge', 'column' => 3],
                    ['number' => 29, 'label' => 'Bixby Creek Bridge', 'column' => 3],
                    ['number' => 30, 'label' => 'Akashi Kaikyo Bridge', 'column' => 3],
                    ['number' => 31, 'label' => 'Santorini', 'column' => 4],
                    ['number' => 32, 'label' => 'Maui', 'column' => 4],
                    ['number' => 33, 'label' => 'Iceland', 'column' => 4],
                    ['number' => 34, 'label' => 'Galapagos', 'column' => 4],
                    ['number' => 35, 'label' => 'Bora Bora', 'column' => 4],
                    ['number' => 36, 'label' => 'Madagascar', 'column' => 4],
                    ['number' => 37, 'label' => 'Sicily', 'column' => 4],
                    ['number' => 38, 'label' => 'Bali', 'column' => 4],
                    ['number' => 39, 'label' => 'Key West', 'column' => 4],
                    ['number' => 40, 'label' => 'Easter Island', 'column' => 4],
                    ['number' => 41, 'label' => 'Niagara Falls', 'column' => 5],
                    ['number' => 42, 'label' => 'Victoria Falls', 'column' => 5],
                    ['number' => 43, 'label' => 'Angel Falls', 'column' => 5],
                    ['number' => 44, 'label' => 'Iguazu Falls', 'column' => 5],
                    ['number' => 45, 'label' => 'Yosemite Falls', 'column' => 5],
                    ['number' => 46, 'label' => 'Multnomah Falls', 'column' => 5],
                    ['number' => 47, 'label' => 'Gullfoss', 'column' => 5],
                    ['number' => 48, 'label' => 'Plitvice Falls', 'column' => 5],
                    ['number' => 49, 'label' => 'Burney Falls', 'column' => 5],
                    ['number' => 50, 'label' => 'Havasu Falls', 'column' => 5],
                ],
            ],
            [
                'slug' => 'world-cities',
                'name' => 'World Cities',
                'description' => '50 iconic destinations across the Americas, Europe, Asia, Africa & Oceania.',
                'defaultColumns' => [
                    'labels' => ['NAM', 'EUR', 'ASI', 'SAM', 'OCE'],
                    'fullNames' => ['North America', 'Europe', 'Asia', 'South America & Africa', 'Oceania & Islands'],
                    'colors' => ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'],
                ],
                'items' => [
                    ['number' => 1, 'label' => 'San Francisco', 'column' => 1],
                    ['number' => 2, 'label' => 'New York City', 'column' => 1],
                    ['number' => 3, 'label' => 'Chicago', 'column' => 1],
                    ['number' => 4, 'label' => 'New Orleans', 'column' => 1],
                    ['number' => 5, 'label' => 'Vancouver', 'column' => 1],
                    ['number' => 6, 'label' => 'Montreal', 'column' => 1],
                    ['number' => 7, 'label' => 'Mexico City', 'column' => 1],
                    ['number' => 8, 'label' => 'Seattle', 'column' => 1],
                    ['number' => 9, 'label' => 'Boston', 'column' => 1],
                    ['number' => 10, 'label' => 'Austin', 'column' => 1],
                    ['number' => 11, 'label' => 'London', 'column' => 2],
                    ['number' => 12, 'label' => 'Paris', 'column' => 2],
                    ['number' => 13, 'label' => 'Rome', 'column' => 2],
                    ['number' => 14, 'label' => 'Barcelona', 'column' => 2],
                    ['number' => 15, 'label' => 'Amsterdam', 'column' => 2],
                    ['number' => 16, 'label' => 'Prague', 'column' => 2],
                    ['number' => 17, 'label' => 'Vienna', 'column' => 2],
                    ['number' => 18, 'label' => 'Lisbon', 'column' => 2],
                    ['number' => 19, 'label' => 'Edinburgh', 'column' => 2],
                    ['number' => 20, 'label' => 'Reykjavik', 'column' => 2],
                    ['number' => 21, 'label' => 'Tokyo', 'column' => 3],
                    ['number' => 22, 'label' => 'Kyoto', 'column' => 3],
                    ['number' => 23, 'label' => 'Seoul', 'column' => 3],
                    ['number' => 24, 'label' => 'Bangkok', 'column' => 3],
                    ['number' => 25, 'label' => 'Singapore', 'column' => 3],
                    ['number' => 26, 'label' => 'Taipei', 'column' => 3],
                    ['number' => 27, 'label' => 'Hong Kong', 'column' => 3],
                    ['number' => 28, 'label' => 'Hanoi', 'column' => 3],
                    ['number' => 29, 'label' => 'Mumbai', 'column' => 3],
                    ['number' => 30, 'label' => 'Istanbul', 'column' => 3],
                    ['number' => 31, 'label' => 'Rio de Janeiro', 'column' => 4],
                    ['number' => 32, 'label' => 'Buenos Aires', 'column' => 4],
                    ['number' => 33, 'label' => 'Lima', 'column' => 4],
                    ['number' => 34, 'label' => 'Cartagena', 'column' => 4],
                    ['number' => 35, 'label' => 'Santiago', 'column' => 4],
                    ['number' => 36, 'label' => 'Cape Town', 'column' => 4],
                    ['number' => 37, 'label' => 'Marrakech', 'column' => 4],
                    ['number' => 38, 'label' => 'Cairo', 'column' => 4],
                    ['number' => 39, 'label' => 'Nairobi', 'column' => 4],
                    ['number' => 40, 'label' => 'Zanzibar', 'column' => 4],
                    ['number' => 41, 'label' => 'Sydney', 'column' => 5],
                    ['number' => 42, 'label' => 'Melbourne', 'column' => 5],
                    ['number' => 43, 'label' => 'Auckland', 'column' => 5],
                    ['number' => 44, 'label' => 'Queenstown', 'column' => 5],
                    ['number' => 45, 'label' => 'Honolulu', 'column' => 5],
                    ['number' => 46, 'label' => 'Suva', 'column' => 5],
                    ['number' => 47, 'label' => 'Perth', 'column' => 5],
                    ['number' => 48, 'label' => 'Brisbane', 'column' => 5],
                    ['number' => 49, 'label' => 'Hobart', 'column' => 5],
                    ['number' => 50, 'label' => 'Wellington', 'column' => 5],
                ],
            ],
            [
                'slug' => 'comfort-food-night',
                'name' => 'Comfort Food & Dinner Night',
                'description' => '50 crowd-pleasing appetizers, mains, sides, desserts, and drinks for community dinner nights.',
                'defaultColumns' => [
                    'labels' => ['APP', 'MAN', 'SID', 'DES', 'DRK'],
                    'fullNames' => ['Appetizers', 'Main Dishes', 'Classic Sides', 'Desserts', 'Drinks'],
                    'colors' => ['#fca5a5', '#fdba74', '#fef08a', '#f9a8d4', '#93c5fd'],
                ],
                'items' => [
                    ['number' => 1, 'label' => 'Mozzarella Sticks', 'column' => 1],
                    ['number' => 2, 'label' => 'Spinach Artichoke Dip', 'column' => 1],
                    ['number' => 3, 'label' => 'Garlic Bread', 'column' => 1],
                    ['number' => 4, 'label' => 'Buffalo Wings', 'column' => 1],
                    ['number' => 5, 'label' => 'Nachos Supreme', 'column' => 1],
                    ['number' => 6, 'label' => 'Onion Rings', 'column' => 1],
                    ['number' => 7, 'label' => 'Deviled Eggs', 'column' => 1],
                    ['number' => 8, 'label' => 'Bruschetta', 'column' => 1],
                    ['number' => 9, 'label' => 'Pretzel Bites', 'column' => 1],
                    ['number' => 10, 'label' => 'Jalapeno Poppers', 'column' => 1],
                    ['number' => 11, 'label' => 'Lasagna', 'column' => 2],
                    ['number' => 12, 'label' => 'Roast Chicken', 'column' => 2],
                    ['number' => 13, 'label' => 'BBQ Pulled Pork', 'column' => 2],
                    ['number' => 14, 'label' => 'Spaghetti & Meatballs', 'column' => 2],
                    ['number' => 15, 'label' => 'Fish & Chips', 'column' => 2],
                    ['number' => 16, 'label' => 'Beef Chili', 'column' => 2],
                    ['number' => 17, 'label' => 'Chicken Pot Pie', 'column' => 2],
                    ['number' => 18, 'label' => 'Street Tacos', 'column' => 2],
                    ['number' => 19, 'label' => 'Grilled Cheese', 'column' => 2],
                    ['number' => 20, 'label' => 'Meatloaf', 'column' => 2],
                    ['number' => 21, 'label' => 'Mac & Cheese', 'column' => 3],
                    ['number' => 22, 'label' => 'Mashed Potatoes', 'column' => 3],
                    ['number' => 23, 'label' => 'Coleslaw', 'column' => 3],
                    ['number' => 24, 'label' => 'Cornbread', 'column' => 3],
                    ['number' => 25, 'label' => 'Caesar Salad', 'column' => 3],
                    ['number' => 26, 'label' => 'French Fries', 'column' => 3],
                    ['number' => 27, 'label' => 'Baked Beans', 'column' => 3],
                    ['number' => 28, 'label' => 'Potato Salad', 'column' => 3],
                    ['number' => 29, 'label' => 'Roasted Brussels', 'column' => 3],
                    ['number' => 30, 'label' => 'Biscuits & Gravy', 'column' => 3],
                    ['number' => 31, 'label' => 'Apple Pie', 'column' => 4],
                    ['number' => 32, 'label' => 'Chocolate Cake', 'column' => 4],
                    ['number' => 33, 'label' => 'Cheesecake', 'column' => 4],
                    ['number' => 34, 'label' => 'Brownie Sundae', 'column' => 4],
                    ['number' => 35, 'label' => 'Tiramisu', 'column' => 4],
                    ['number' => 36, 'label' => 'Peach Cobbler', 'column' => 4],
                    ['number' => 37, 'label' => 'Key Lime Pie', 'column' => 4],
                    ['number' => 38, 'label' => 'Cinnamon Rolls', 'column' => 4],
                    ['number' => 39, 'label' => 'Churros', 'column' => 4],
                    ['number' => 40, 'label' => 'Banana Split', 'column' => 4],
                    ['number' => 41, 'label' => 'Root Beer Float', 'column' => 5],
                    ['number' => 42, 'label' => 'Fresh Lemonade', 'column' => 5],
                    ['number' => 43, 'label' => 'Iced Tea', 'column' => 5],
                    ['number' => 44, 'label' => 'Hot Cocoa', 'column' => 5],
                    ['number' => 45, 'label' => 'Craft IPA', 'column' => 5],
                    ['number' => 46, 'label' => 'House Red Wine', 'column' => 5],
                    ['number' => 47, 'label' => 'Ginger Beer', 'column' => 5],
                    ['number' => 48, 'label' => 'Apple Cider', 'column' => 5],
                    ['number' => 49, 'label' => 'Espresso', 'column' => 5],
                    ['number' => 50, 'label' => 'Sparkling Water', 'column' => 5],
                ],
            ],
            [
                'slug' => 'us-presidents',
                'name' => 'U.S. Presidents',
                'description' => '45 U.S. Presidents with public-domain official portraits (auto-split into 5 chronological columns).',
                'defaultColumns' => [
                    'labels' => ['B', 'I', 'N', 'G', 'O'],
                    'fullNames' => ['', '', '', '', ''],
                    'colors' => ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'],
                ],
                'items' => [
                    ['number' => 1, 'label' => 'George Washington', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/1-George-Washington.jpg'],
                    ['number' => 2, 'label' => 'John Adams', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/2-John-Adams.jpg'],
                    ['number' => 3, 'label' => 'Thomas Jefferson', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/3-Thomas-Jefferson.jpg'],
                    ['number' => 4, 'label' => 'James Madison', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/4-James-Madison.jpg'],
                    ['number' => 5, 'label' => 'James Monroe', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/5-James-Monroe.jpg'],
                    ['number' => 6, 'label' => 'John Quincy Adams', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/6-John-Quincy-Adams.jpg'],
                    ['number' => 7, 'label' => 'Andrew Jackson', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/7-Andrew-Jackson.jpg'],
                    ['number' => 8, 'label' => 'Martin Van Buren', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/8-Martin-Van-Buren.jpg'],
                    ['number' => 9, 'label' => 'William Henry Harrison', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/9-William-Henry-Harrison.jpg'],
                    ['number' => 10, 'label' => 'John Tyler', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/10-John-Tyler.jpg'],
                    ['number' => 11, 'label' => 'James K. Polk', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/11-James-K-Polk.jpg'],
                    ['number' => 12, 'label' => 'Zachary Taylor', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/12-Zachary-Taylor.jpg'],
                    ['number' => 13, 'label' => 'Millard Fillmore', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/13-Millard-Fillmore.jpg'],
                    ['number' => 14, 'label' => 'Franklin Pierce', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/14-Franklin-Pierce.jpg'],
                    ['number' => 15, 'label' => 'James Buchanan', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/15-James-Buchanan.jpg'],
                    ['number' => 16, 'label' => 'Abraham Lincoln', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/16-Abraham-Lincoln.jpg'],
                    ['number' => 17, 'label' => 'Andrew Johnson', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/17-Andrew-Johnson.jpg'],
                    ['number' => 18, 'label' => 'Ulysses S. Grant', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/18-Ulysses-S-Grant.jpg'],
                    ['number' => 19, 'label' => 'Rutherford B. Hayes', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/19-Rutherford-B-Hayes.jpg'],
                    ['number' => 20, 'label' => 'James A. Garfield', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/20-James-A-Garfield.jpg'],
                    ['number' => 21, 'label' => 'Chester A. Arthur', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/21-Chester-A-Arthur.jpg'],
                    ['number' => 22, 'label' => 'Grover Cleveland', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/22-Grover-Cleveland.jpg'],
                    ['number' => 23, 'label' => 'Benjamin Harrison', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/23-Benjamin-Harrison.jpg'],
                    ['number' => 25, 'label' => 'William McKinley', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/25-William-McKinley.jpg'],
                    ['number' => 26, 'label' => 'Theodore Roosevelt', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/26-Theodore-Roosevelt.jpg'],
                    ['number' => 27, 'label' => 'William Howard Taft', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/27-William-Howard-Taft.jpg'],
                    ['number' => 28, 'label' => 'Woodrow Wilson', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/28-Woodrow-Wilson.jpg'],
                    ['number' => 29, 'label' => 'Warren G. Harding', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/29-Warren-G-Harding.jpg'],
                    ['number' => 30, 'label' => 'Calvin Coolidge', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/30-Calvin-Coolidge.jpg'],
                    ['number' => 31, 'label' => 'Herbert Hoover', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/31-Herbert-Hoover.jpg'],
                    ['number' => 32, 'label' => 'Franklin D. Roosevelt', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/32-Franklin-D-Roosevelt.jpg'],
                    ['number' => 33, 'label' => 'Harry S. Truman', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/33-Harry-S-Truman.jpg'],
                    ['number' => 34, 'label' => 'Dwight D. Eisenhower', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/34-Dwight-D-Eisenhower.jpg'],
                    ['number' => 35, 'label' => 'John F. Kennedy', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/35-John-F-Kennedy.jpg'],
                    ['number' => 36, 'label' => 'Lyndon B. Johnson', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/36-Lyndon-B-Johnson.jpg'],
                    ['number' => 37, 'label' => 'Richard Nixon', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/37-Richard-Nixon.jpg'],
                    ['number' => 38, 'label' => 'Gerald Ford', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/38-Gerald-Ford.jpg'],
                    ['number' => 39, 'label' => 'Jimmy Carter', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/39-Jimmy-Carter.jpg'],
                    ['number' => 40, 'label' => 'Ronald Reagan', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/40-Ronald-Reagan.jpg'],
                    ['number' => 41, 'label' => 'George H. W. Bush', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/41-George-H-W-Bush.jpg'],
                    ['number' => 42, 'label' => 'Bill Clinton', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/42-Bill-Clinton.jpg'],
                    ['number' => 43, 'label' => 'George W. Bush', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/43-George-W-Bush.jpg'],
                    ['number' => 44, 'label' => 'Barack Obama', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/44-Barack-Obama.jpg'],
                    ['number' => 45, 'label' => 'Donald Trump', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/45-Donald-Trump.jpg'],
                    ['number' => 46, 'label' => 'Joe Biden', 'column' => null, 'imageRef' => 'assets/curated/us-presidents/46-Joe-Biden.jpg'],
                ],
            ],
            [
                'slug' => 'us-state-flags',
                'name' => 'U.S. State Flags',
                'description' => 'All 50 U.S. State Flags with royalty-free flag graphics.',
                'defaultColumns' => [
                    'labels' => ['B', 'I', 'N', 'G', 'O'],
                    'fullNames' => ['', '', '', '', ''],
                    'colors' => ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'],
                ],
                'items' => [
                    ['number' => 1, 'label' => 'Alabama', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/1-Alabama.jpg'],
                    ['number' => 2, 'label' => 'Alaska', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/2-Alaska.jpg'],
                    ['number' => 3, 'label' => 'Arizona', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/3-Arizona.jpg'],
                    ['number' => 4, 'label' => 'Arkansas', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/4-Arkansas.jpg'],
                    ['number' => 5, 'label' => 'California', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/5-California.jpg'],
                    ['number' => 6, 'label' => 'Colorado', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/6-Colorado.jpg'],
                    ['number' => 7, 'label' => 'Connecticut', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/7-Connecticut.jpg'],
                    ['number' => 8, 'label' => 'Delaware', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/8-Delaware.jpg'],
                    ['number' => 9, 'label' => 'Florida', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/9-Florida.jpg'],
                    ['number' => 10, 'label' => 'Georgia', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/10-Georgia.jpg'],
                    ['number' => 11, 'label' => 'Hawaii', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/11-Hawaii.jpg'],
                    ['number' => 12, 'label' => 'Idaho', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/12-Idaho.jpg'],
                    ['number' => 13, 'label' => 'Illinois', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/13-Illinois.jpg'],
                    ['number' => 14, 'label' => 'Indiana', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/14-Indiana.jpg'],
                    ['number' => 15, 'label' => 'Iowa', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/15-Iowa.jpg'],
                    ['number' => 16, 'label' => 'Kansas', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/16-Kansas.jpg'],
                    ['number' => 17, 'label' => 'Kentucky', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/17-Kentucky.jpg'],
                    ['number' => 18, 'label' => 'Louisiana', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/18-Louisiana.jpg'],
                    ['number' => 19, 'label' => 'Maine', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/19-Maine.jpg'],
                    ['number' => 20, 'label' => 'Maryland', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/20-Maryland.jpg'],
                    ['number' => 21, 'label' => 'Massachusetts', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/21-Massachusetts.jpg'],
                    ['number' => 22, 'label' => 'Michigan', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/22-Michigan.jpg'],
                    ['number' => 23, 'label' => 'Minnesota', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/23-Minnesota.jpg'],
                    ['number' => 24, 'label' => 'Mississippi', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/24-Mississippi.jpg'],
                    ['number' => 25, 'label' => 'Missouri', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/25-Missouri.jpg'],
                    ['number' => 26, 'label' => 'Montana', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/26-Montana.jpg'],
                    ['number' => 27, 'label' => 'Nebraska', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/27-Nebraska.jpg'],
                    ['number' => 28, 'label' => 'Nevada', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/28-Nevada.jpg'],
                    ['number' => 29, 'label' => 'New Hampshire', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/29-New-Hampshire.jpg'],
                    ['number' => 30, 'label' => 'New Jersey', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/30-New-Jersey.jpg'],
                    ['number' => 31, 'label' => 'New Mexico', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/31-New-Mexico.jpg'],
                    ['number' => 32, 'label' => 'New York', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/32-New-York.jpg'],
                    ['number' => 33, 'label' => 'North Carolina', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/33-North-Carolina.jpg'],
                    ['number' => 34, 'label' => 'North Dakota', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/34-North-Dakota.jpg'],
                    ['number' => 35, 'label' => 'Ohio', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/35-Ohio.jpg'],
                    ['number' => 36, 'label' => 'Oklahoma', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/36-Oklahoma.jpg'],
                    ['number' => 37, 'label' => 'Oregon', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/37-Oregon.jpg'],
                    ['number' => 38, 'label' => 'Pennsylvania', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/38-Pennsylvania.jpg'],
                    ['number' => 39, 'label' => 'Rhode Island', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/39-Rhode-Island.jpg'],
                    ['number' => 40, 'label' => 'South Carolina', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/40-South-Carolina.jpg'],
                    ['number' => 41, 'label' => 'South Dakota', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/41-South-Dakota.jpg'],
                    ['number' => 42, 'label' => 'Tennessee', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/42-Tennessee.jpg'],
                    ['number' => 43, 'label' => 'Texas', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/43-Texas.jpg'],
                    ['number' => 44, 'label' => 'Utah', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/44-Utah.jpg'],
                    ['number' => 45, 'label' => 'Vermont', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/45-Vermont.jpg'],
                    ['number' => 46, 'label' => 'Virginia', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/46-Virginia.jpg'],
                    ['number' => 47, 'label' => 'Washington', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/47-Washington.jpg'],
                    ['number' => 48, 'label' => 'West Virginia', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/48-West-Virginia.jpg'],
                    ['number' => 49, 'label' => 'Wisconsin', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/49-Wisconsin.jpg'],
                    ['number' => 50, 'label' => 'Wyoming', 'column' => null, 'imageRef' => 'assets/curated/us-state-flags/50-Wyoming.jpg'],
                ],
            ],
        ];

        $created = [];
        foreach ($starters as $st) {
            $chk = $pdo->prepare('SELECT id FROM catalog_packs WHERE slug = :s LIMIT 1');
            $chk->execute([':s' => $st['slug']]);
            if ($chk->fetch() !== false) {
                continue;
            }
            self::savePack($pdo, $ownerId, [
                'name' => $st['name'],
                'description' => $st['description'],
                'isPublished' => true,
                'defaultColumns' => $st['defaultColumns'],
                'items' => $st['items'],
            ]);
            $created[] = $st['name'];
        }
        return $created;
    }
}
