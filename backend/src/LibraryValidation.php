<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;

/**
 * Deterministic library helpers shared between CatalogRepo and LibraryRepo.
 */
final class LibraryValidation
{
    public const DEFAULT_COL_CODES = ['B', 'I', 'N', 'G', 'O'];
    public const DEFAULT_COL_FULL = ['', '', '', '', ''];
    public const DEFAULT_COL_COLORS = ['#fca5a5', '#fdba74', '#fef08a', '#86efac', '#93c5fd'];

    public static function slugify(string $name, string $fallback = 'library'): string
    {
        $slug = strtolower(trim($name));
        $slug = preg_replace('/[^a-z0-9]+/', '-', $slug) ?? '';
        $slug = trim($slug, '-');
        if ($slug === '') {
            $slug = $fallback;
        }
        return substr($slug, 0, 80);
    }

    /**
     * Validates an image URL/reference under the zero-user-upload policy:
     * - Regular users: empty OR public https:// URL only (blocks data:, javascript:, http://, local paths).
     * - Curated catalog / owner-vetted relative paths: allows safe relative assets/catalog/... paths too.
     */
    public static function sanitizeImageRef(?string $raw, bool $allowCuratedRelative = false): ?string
    {
        if ($raw === null) {
            return null;
        }
        $val = trim($raw);
        if ($val === '') {
            return null;
        }
        if (strlen($val) > 512) {
            Http::json(400, ['ok' => false, 'error' => 'Image URL is too long (max 512 characters).']);
        }
        if (preg_match('/^https:\/\//i', $val)) {
            if (!filter_var($val, FILTER_VALIDATE_URL)) {
                Http::json(400, ['ok' => false, 'error' => 'Invalid HTTPS image URL: ' . mb_substr($val, 0, 80)]);
            }
            return $val;
        }
        if ($allowCuratedRelative && preg_match('/^assets\/curated\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9._-]+\.(?:jpe?g|png|webp|gif)$/i', $val) && !str_contains($val, '..')) {
            return $val;
        }
        Http::json(400, ['ok' => false, 'error' => 'Custom images must be public https:// URLs (file uploads are restricted to the platform Owner).']);
    }

    /**
     * @param array<string, mixed>|null $raw
     * @return array{labels: array<int, string>, fullNames: array<int, string>, colors: array<int, string>}
     */
    public static function normalizeColumns(?array $raw): array
    {
        $in = is_array($raw) ? $raw : [];
        $rawLabels = is_array($in['labels'] ?? null) ? $in['labels'] : [];
        $rawFull = is_array($in['fullNames'] ?? null) ? $in['fullNames'] : [];
        $rawColors = is_array($in['colors'] ?? null) ? $in['colors'] : [];

        $labels = [];
        $fullNames = [];
        $colors = [];
        for ($i = 0; $i < 5; $i++) {
            $lbl = isset($rawLabels[$i]) ? trim((string)$rawLabels[$i]) : '';
            $labels[] = mb_substr($lbl, 0, 20);

            $fn = isset($rawFull[$i]) ? trim((string)$rawFull[$i]) : '';
            $fullNames[] = mb_substr($fn, 0, 32);

            $col = isset($rawColors[$i]) ? trim((string)$rawColors[$i]) : '';
            $colors[] = preg_match('/^#[0-9a-fA-F]{6}$/', $col) ? strtolower($col) : self::DEFAULT_COL_COLORS[$i];
        }

        return [
            'labels' => $labels,
            'fullNames' => $fullNames,
            'colors' => $colors,
        ];
    }

    /**
     * @param array<int, mixed> $rawItems
     * @return array<int, array{number: int, label: string, column: int|null, imageRef: string|null}>
     */
    public static function normalizeItems(array $rawItems, bool $allowCuratedRelative = false): array
    {
        if (count($rawItems) > 500) {
            Http::json(400, ['ok' => false, 'error' => 'A library may contain at most 500 items.']);
        }
        $out = [];
        foreach ($rawItems as $raw) {
            if (!is_array($raw)) {
                continue;
            }
            $label = trim((string)($raw['label'] ?? ''));
            if ($label === '') {
                continue;
            }
            $num = isset($raw['number']) ? (int)$raw['number'] : (count($out) + 1);
            $col = null;
            if (isset($raw['column']) && $raw['column'] !== '' && $raw['column'] !== null) {
                $c = (int)$raw['column'];
                if ($c >= 1 && $c <= 5) {
                    $col = $c;
                }
            }
            $img = self::sanitizeImageRef(
                isset($raw['imageRef']) ? (string)$raw['imageRef'] : (isset($raw['imageUrl']) ? (string)$raw['imageUrl'] : null),
                $allowCuratedRelative
            );
            $out[] = [
                'number' => $num,
                'label' => mb_substr($label, 0, 200),
                'column' => $col,
                'imageRef' => $img,
            ];
        }
        return $out;
    }

    /**
     * Deterministic content fingerprint over sorted items + hasFreeSpace so
     * seed-invalidating changes are unambiguously detectable.
     *
     * @param array<int, array{number: int, label: string, column: int|null, imageRef: string|null}> $items
     */
    public static function computeFingerprint(array $items, bool $hasFreeSpace): string
    {
        $norm = $items;
        usort($norm, static function (array $a, array $b): int {
            if ($a['number'] !== $b['number']) {
                return $a['number'] <=> $b['number'];
            }
            return strcmp(strtolower($a['label']), strtolower($b['label']));
        });
        $parts = [$hasFreeSpace ? 'FREE:1' : 'FREE:0'];
        foreach ($norm as $it) {
            $parts[] = $it['number'] . '|' . strtolower($it['label']) . '|' . ($it['column'] ?? 0);
        }
        return strtoupper(substr(hash('sha256', implode("\n", $parts)), 0, 12));
    }

    /**
     * Strips any legacy base64/uploaded templateImages from template_json (zero-upload policy).
     *
     * @param array<string, mixed>|null $raw
     * @return array<string, mixed>
     */
    public static function sanitizeTemplate(?array $raw): array
    {
        if (!is_array($raw)) {
            return [];
        }
        $clean = $raw;
        unset($clean['templateImages'], $clean['templateImageDataUrl'], $clean['backgroundImageDataUrl']);
        return $clean;
    }
}
