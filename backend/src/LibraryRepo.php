<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;

/**
 * Multi-tenant CRUD for user-owned playable & printable Libraries.
 * Every query is strictly scoped to owner_user_id.
 */
final class LibraryRepo
{
    /**
     * @return array<int, array<string, mixed>>
     */
    public static function listForUser(PDO $pdo, int $userId): array
    {
        $stmt = $pdo->prepare(
            'SELECT * FROM libraries WHERE owner_user_id = :uid ORDER BY updated_at DESC, id DESC'
        );
        $stmt->execute([':uid' => $userId]);
        $libs = $stmt->fetchAll();
        if (empty($libs)) {
            return [];
        }

        $libIds = array_map(static fn (array $r): int => (int)$r['id'], $libs);
        $inClause = implode(',', $libIds);

        $itemsByLib = [];
        foreach ($pdo->query("SELECT * FROM library_items WHERE library_id IN ($inClause) ORDER BY sort_order ASC, id ASC")->fetchAll() as $row) {
            $lid = (int)$row['library_id'];
            $itemsByLib[$lid][] = [
                'id' => (int)$row['id'],
                'number' => (int)$row['item_number'],
                'label' => (string)$row['label'],
                'column' => $row['pinned_column'] !== null ? (int)$row['pinned_column'] : null,
                'imageRef' => $row['image_ref'] !== null ? (string)$row['image_ref'] : '',
            ];
        }

        $seedsByLib = [];
        $seedMetaByLib = [];
        foreach ($pdo->query("SELECT library_id, seed, has_free_space FROM library_paper_seeds WHERE library_id IN ($inClause) ORDER BY id ASC")->fetchAll() as $row) {
            $lid = (int)$row['library_id'];
            $seedInt = (int)$row['seed'];
            $seedsByLib[$lid][] = $seedInt;
            $seedMetaByLib[$lid][(string)$seedInt] = ['hasFreeSpace' => !isset($row['has_free_space']) || !empty($row['has_free_space'])];
        }

        $out = [];
        foreach ($libs as $l) {
            $lid = (int)$l['id'];
            $out[] = self::formatLibraryRow($l, $itemsByLib[$lid] ?? [], $seedsByLib[$lid] ?? [], $seedMetaByLib[$lid] ?? []);
        }
        return $out;
    }

    /**
     * @return array<string, mixed>|null
     */
    public static function getForUser(PDO $pdo, int $userId, int $libraryId): ?array
    {
        $stmt = $pdo->prepare('SELECT * FROM libraries WHERE id = :id AND owner_user_id = :uid LIMIT 1');
        $stmt->execute([':id' => $libraryId, ':uid' => $userId]);
        $row = $stmt->fetch();
        if (!is_array($row)) {
            return null;
        }

        $itemStmt = $pdo->prepare('SELECT * FROM library_items WHERE library_id = :lid ORDER BY sort_order ASC, id ASC');
        $itemStmt->execute([':lid' => $libraryId]);
        $items = [];
        foreach ($itemStmt->fetchAll() as $r) {
            $items[] = [
                'id' => (int)$r['id'],
                'number' => (int)$r['item_number'],
                'label' => (string)$r['label'],
                'column' => $r['pinned_column'] !== null ? (int)$r['pinned_column'] : null,
                'imageRef' => $r['image_ref'] !== null ? (string)$r['image_ref'] : '',
            ];
        }

        $seedStmt = $pdo->prepare('SELECT seed, has_free_space FROM library_paper_seeds WHERE library_id = :lid ORDER BY id ASC');
        $seedStmt->execute([':lid' => $libraryId]);
        $seeds = [];
        $seedMeta = [];
        foreach ($seedStmt->fetchAll() as $sr) {
            $seedInt = (int)$sr['seed'];
            $seeds[] = $seedInt;
            $seedMeta[(string)$seedInt] = ['hasFreeSpace' => !isset($sr['has_free_space']) || !empty($sr['has_free_space'])];
        }

        return self::formatLibraryRow($row, $items, $seeds, $seedMeta);
    }

    /**
     * @param array<string, mixed> $row
     * @param array<int, array<string, mixed>> $items
     * @param array<int, int> $paperSeeds
     * @param array<string, array{hasFreeSpace: bool}> $paperSeedMeta
     * @return array<string, mixed>
     */
    private static function formatLibraryRow(array $row, array $items, array $paperSeeds, array $paperSeedMeta = []): array
    {
        $colsRaw = !empty($row['columns_json']) && is_string($row['columns_json'])
            ? json_decode($row['columns_json'], true)
            : null;
        $tplRaw = !empty($row['template_json']) && is_string($row['template_json'])
            ? json_decode($row['template_json'], true)
            : null;

        return [
            'id' => (int)$row['id'],
            'ownerUserId' => (int)$row['owner_user_id'],
            'sourcePackId' => $row['source_pack_id'] !== null ? (int)$row['source_pack_id'] : null,
            'sourceCatalogPackId' => $row['source_pack_id'] !== null ? (int)$row['source_pack_id'] : null,
            'slug' => (string)$row['slug'],
            'name' => (string)$row['name'],
            'imageMode' => (string)$row['image_mode'],
            'hasFreeSpace' => !empty($row['has_free_space']),
            'columns' => LibraryValidation::normalizeColumns(is_array($colsRaw) ? $colsRaw : null),
            'template' => is_array($tplRaw) ? $tplRaw : [],
            'fingerprint' => (string)$row['fingerprint'],
            'itemCount' => count($items),
            'paperSeedCount' => count($paperSeeds),
            'items' => $items,
            'paperSeeds' => $paperSeeds,
            'paperSeedMeta' => (object)$paperSeedMeta,
            'createdAt' => $row['created_at'],
            'updatedAt' => $row['updated_at'],
        ];
    }

    private static function generateUniqueSlug(PDO $pdo, int $userId, string $name, ?int $excludeLibId = null): string
    {
        $base = LibraryValidation::slugify($name, 'library');
        $slug = $base;
        for ($n = 2; $n <= 99; $n++) {
            $sql = 'SELECT id FROM libraries WHERE owner_user_id = :uid AND slug = :slug';
            $params = [':uid' => $userId, ':slug' => $slug];
            if ($excludeLibId !== null) {
                $sql .= ' AND id <> :ex';
                $params[':ex'] = $excludeLibId;
            }
            $stmt = $pdo->prepare($sql . ' LIMIT 1');
            $stmt->execute($params);
            if ($stmt->fetch() === false) {
                return $slug;
            }
            $slug = substr($base, 0, 72) . '-' . $n;
        }
        return substr($base, 0, 68) . '-' . bin2hex(random_bytes(3));
    }

    public static function assertQuota(PDO $pdo, array $user): void
    {
        $maxLibs = max(1, (int)($user['maxLibraries'] ?? 25));
        $stmt = $pdo->prepare('SELECT COUNT(*) FROM libraries WHERE owner_user_id = :uid');
        $stmt->execute([':uid' => (int)$user['id']]);
        $current = (int)$stmt->fetchColumn();
        if ($current >= $maxLibs) {
            Http::json(403, [
                'ok' => false,
                'error' => 'Library limit reached (' . $current . ' / ' . $maxLibs . '). Delete an unused library or request a higher quota.',
            ]);
        }
    }

    /**
     * Creates or updates a user-owned library inside a single transaction.
     *
     * @param array<string, mixed> $user
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function saveForUser(PDO $pdo, array $user, array $body): array
    {
        $userId = (int)$user['id'];
        $isOwner = ($user['role'] ?? 'user') === 'owner';
        $libraryId = isset($body['id']) ? (int)$body['id'] : 0;

        $name = trim((string)($body['name'] ?? ''));
        if ($name === '') {
            Http::json(400, ['ok' => false, 'error' => 'Library name is required.']);
        }
        $name = mb_substr($name, 0, 160);

        $hasFreeSpace = array_key_exists('hasFreeSpace', $body) ? (bool)$body['hasFreeSpace'] : true;
        $columns = LibraryValidation::normalizeColumns(is_array($body['columns'] ?? null) ? $body['columns'] : null);
        $template = LibraryValidation::sanitizeTemplate(is_array($body['template'] ?? null) ? $body['template'] : []);
        $clearPaperSeeds = !empty($body['clearPaperSeeds']);

        // Allow curated relative paths if owner OR if library was imported from a curated catalog pack
        $existing = null;
        if ($libraryId > 0) {
            $sel = $pdo->prepare('SELECT * FROM libraries WHERE id = :id AND owner_user_id = :uid LIMIT 1');
            $sel->execute([':id' => $libraryId, ':uid' => $userId]);
            $existing = $sel->fetch();
            if (!is_array($existing)) {
                Http::json(404, ['ok' => false, 'error' => 'Library not found.']);
            }
        } else {
            self::assertQuota($pdo, $user);
        }

        $isAdmin = Auth::isAdmin($user);
        $isImported = ($existing !== null && $existing['source_pack_id'] !== null);

        // Read-only imported catalog libraries: non-admins may only update Card Designer styling (template).
        if ($isImported && !$isAdmin) {
            $existingColsRaw = !empty($existing['columns_json']) && is_string($existing['columns_json'])
                ? json_decode($existing['columns_json'], true)
                : null;
            $existingCols = LibraryValidation::normalizeColumns(is_array($existingColsRaw) ? $existingColsRaw : null);
            $upd = $pdo->prepare(
                'UPDATE libraries SET template_json = :tpl WHERE id = :id AND owner_user_id = :uid'
            );
            $upd->execute([
                ':tpl' => json_encode($template, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                ':id' => $libraryId,
                ':uid' => $userId,
            ]);
            $saved = self::getForUser($pdo, $userId, $libraryId);
            if ($saved === null) {
                throw new \RuntimeException('Failed to reload saved library.');
            }
            return $saved;
        }

        $allowCurated = $isAdmin || $isImported;
        $rawItems = is_array($body['items'] ?? null) ? $body['items'] : [];
        $items = LibraryValidation::normalizeItems($rawItems, $allowCurated);

        $hasAnyExternal = false;
        $hasAnyCurated = false;
        foreach ($items as $it) {
            if (!empty($it['imageRef'])) {
                if (preg_match('/^https:\/\//i', $it['imageRef'])) {
                    $hasAnyExternal = true;
                } else {
                    $hasAnyCurated = true;
                }
            }
        }
        $imageMode = $hasAnyExternal ? 'external_url' : ($hasAnyCurated ? 'curated' : 'text_only');
        $fingerprint = LibraryValidation::computeFingerprint($items, $hasFreeSpace);

        $colsJson = json_encode($columns, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        $tplJson = json_encode($template, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);

        $pdo->beginTransaction();
        try {
            if ($existing === null) {
                $slug = self::generateUniqueSlug($pdo, $userId, $name);
                $ins = $pdo->prepare(
                    'INSERT INTO libraries (owner_user_id, source_pack_id, slug, name, image_mode, has_free_space, columns_json, template_json, fingerprint)
                     VALUES (:uid, NULL, :slug, :name, :mode, :free, :cols, :tpl, :fp)'
                );
                $ins->execute([
                    ':uid' => $userId,
                    ':slug' => $slug,
                    ':name' => $name,
                    ':mode' => $imageMode,
                    ':free' => $hasFreeSpace ? 1 : 0,
                    ':cols' => $colsJson,
                    ':tpl' => $tplJson,
                    ':fp' => $fingerprint,
                ]);
                $libraryId = (int)$pdo->lastInsertId();
            } else {
                $slug = ((string)$existing['name'] !== $name)
                    ? self::generateUniqueSlug($pdo, $userId, $name, $libraryId)
                    : (string)$existing['slug'];

                $upd = $pdo->prepare(
                    'UPDATE libraries
                     SET slug = :slug, name = :name, image_mode = :mode, has_free_space = :free,
                         columns_json = :cols, template_json = :tpl, fingerprint = :fp
                     WHERE id = :id AND owner_user_id = :uid'
                );
                $upd->execute([
                    ':slug' => $slug,
                    ':name' => $name,
                    ':mode' => $imageMode,
                    ':free' => $hasFreeSpace ? 1 : 0,
                    ':cols' => $colsJson,
                    ':tpl' => $tplJson,
                    ':fp' => $fingerprint,
                    ':id' => $libraryId,
                    ':uid' => $userId,
                ]);

                // Replace items cleanly
                $delItems = $pdo->prepare('DELETE FROM library_items WHERE library_id = :lid');
                $delItems->execute([':lid' => $libraryId]);

                // Clear paper seeds if explicitly requested OR if deterministic fingerprint changed
                if ($clearPaperSeeds || ((string)$existing['fingerprint'] !== '' && (string)$existing['fingerprint'] !== $fingerprint)) {
                    $delSeeds = $pdo->prepare('DELETE FROM library_paper_seeds WHERE library_id = :lid');
                    $delSeeds->execute([':lid' => $libraryId]);
                }
            }

            if (!empty($items)) {
                $insItem = $pdo->prepare(
                    'INSERT INTO library_items (library_id, item_number, label, pinned_column, image_ref, sort_order)
                     VALUES (:lid, :num, :lbl, :col, :img, :ord)'
                );
                foreach ($items as $idx => $it) {
                    $insItem->execute([
                        ':lid' => $libraryId,
                        ':num' => $it['number'],
                        ':lbl' => $it['label'],
                        ':col' => $it['column'],
                        ':img' => $it['imageRef'],
                        ':ord' => $idx + 1,
                    ]);
                }
            }

            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        $saved = self::getForUser($pdo, $userId, $libraryId);
        if ($saved === null) {
            throw new \RuntimeException('Failed to reload saved library.');
        }
        return $saved;
    }

    /**
     * Duplicates a user-owned library with zero paper seeds so edits never invalidate prior printed cards.
     *
     * @param array<string, mixed> $user
     * @return array<string, mixed>
     */
    public static function duplicateForUser(PDO $pdo, array $user, int $sourceLibraryId, ?string $newName = null): array
    {
        $userId = (int)$user['id'];
        self::assertQuota($pdo, $user);

        $src = self::getForUser($pdo, $userId, $sourceLibraryId);
        if ($src === null) {
            Http::json(404, ['ok' => false, 'error' => 'Source library not found.']);
        }
        if ($src['sourcePackId'] !== null && !Auth::isAdmin($user)) {
            Http::json(403, ['ok' => false, 'error' => 'Imported catalog libraries cannot be duplicated.']);
        }

        $copyName = trim((string)($newName ?? ''));
        if ($copyName === '') {
            $copyName = $src['name'] . ' (Copy)';
        }
        $copyName = mb_substr($copyName, 0, 160);
        $slug = self::generateUniqueSlug($pdo, $userId, $copyName);

        $pdo->beginTransaction();
        try {
            $ins = $pdo->prepare(
                'INSERT INTO libraries (owner_user_id, source_pack_id, slug, name, image_mode, has_free_space, columns_json, template_json, fingerprint)
                 VALUES (:uid, :spid, :slug, :name, :mode, :free, :cols, :tpl, :fp)'
            );
            $ins->execute([
                ':uid' => $userId,
                ':spid' => $src['sourcePackId'],
                ':slug' => $slug,
                ':name' => $copyName,
                ':mode' => $src['imageMode'],
                ':free' => $src['hasFreeSpace'] ? 1 : 0,
                ':cols' => json_encode($src['columns'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                ':tpl' => json_encode($src['template'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
                ':fp' => $src['fingerprint'],
            ]);
            $newId = (int)$pdo->lastInsertId();

            if (!empty($src['items'])) {
                $insItem = $pdo->prepare(
                    'INSERT INTO library_items (library_id, item_number, label, pinned_column, image_ref, sort_order)
                     VALUES (:lid, :num, :lbl, :col, :img, :ord)'
                );
                foreach ($src['items'] as $idx => $it) {
                    $insItem->execute([
                        ':lid' => $newId,
                        ':num' => (int)$it['number'],
                        ':lbl' => (string)$it['label'],
                        ':col' => $it['column'],
                        ':img' => $it['imageRef'] !== '' ? $it['imageRef'] : null,
                        ':ord' => $idx + 1,
                    ]);
                }
            }
            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        $copy = self::getForUser($pdo, $userId, $newId);
        if ($copy === null) {
            throw new \RuntimeException('Failed to load duplicated library.');
        }
        return $copy;
    }

    public static function deleteForUser(PDO $pdo, int $userId, int $libraryId): void
    {
        $stmt = $pdo->prepare('DELETE FROM libraries WHERE id = :id AND owner_user_id = :uid');
        $stmt->execute([':id' => $libraryId, ':uid' => $userId]);
        if ($stmt->rowCount() === 0) {
            Http::json(404, ['ok' => false, 'error' => 'Library not found.']);
        }
    }

    /**
     * @param array<int, mixed> $rawSeeds
     * @return array{added: int, total: int, paperSeeds: array<int, int>, paperSeedMeta: object}
     */
    public static function registerPaperSeeds(
        PDO $pdo,
        int $userId,
        int $libraryId,
        array $rawSeeds,
        ?string $batchLabel = null,
        bool $hasFreeSpace = true
    ): array {
        $chk = $pdo->prepare('SELECT id FROM libraries WHERE id = :id AND owner_user_id = :uid LIMIT 1');
        $chk->execute([':id' => $libraryId, ':uid' => $userId]);
        if ($chk->fetch() === false) {
            Http::json(404, ['ok' => false, 'error' => 'Library not found.']);
        }

        $cleanSeeds = [];
        foreach ($rawSeeds as $s) {
            $n = (int)$s;
            if ($n > 0) {
                $cleanSeeds[$n] = true;
            }
        }
        $batch = $batchLabel !== null ? mb_substr(trim($batchLabel), 0, 160) : null;
        $freeInt = $hasFreeSpace ? 1 : 0;

        $added = 0;
        if (!empty($cleanSeeds)) {
            $pdo->beginTransaction();
            try {
                $ins = $pdo->prepare(
                    'INSERT IGNORE INTO library_paper_seeds (library_id, seed, batch_label, has_free_space) VALUES (:lid, :seed, :batch, :free)'
                );
                foreach (array_keys($cleanSeeds) as $seed) {
                    $ins->execute([':lid' => $libraryId, ':seed' => $seed, ':batch' => $batch, ':free' => $freeInt]);
                    $added += $ins->rowCount();
                }
                $pdo->commit();
            } catch (\Throwable $e) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                throw $e;
            }
        }

        $sel = $pdo->prepare('SELECT seed, has_free_space FROM library_paper_seeds WHERE library_id = :lid ORDER BY id ASC');
        $sel->execute([':lid' => $libraryId]);
        $all = [];
        $meta = [];
        foreach ($sel->fetchAll() as $r) {
            $sInt = (int)$r['seed'];
            $all[] = $sInt;
            $meta[(string)$sInt] = ['hasFreeSpace' => !isset($r['has_free_space']) || !empty($r['has_free_space'])];
        }

        return ['added' => $added, 'total' => count($all), 'paperSeeds' => $all, 'paperSeedMeta' => (object)$meta];
    }

    public static function clearPaperSeeds(PDO $pdo, int $userId, int $libraryId): int
    {
        $chk = $pdo->prepare('SELECT id FROM libraries WHERE id = :id AND owner_user_id = :uid LIMIT 1');
        $chk->execute([':id' => $libraryId, ':uid' => $userId]);
        if ($chk->fetch() === false) {
            Http::json(404, ['ok' => false, 'error' => 'Library not found.']);
        }
        $del = $pdo->prepare('DELETE FROM library_paper_seeds WHERE library_id = :lid');
        $del->execute([':lid' => $libraryId]);
        return $del->rowCount();
    }
}
