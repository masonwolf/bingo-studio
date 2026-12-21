<?php
declare(strict_types=1);

namespace BingoStudio;

/**
 * Owner-only curated image uploader for Shared Catalog Packs.
 * Regular users (role='user') are strictly blocked from calling these methods.
 * Stores vetted images in public assets/curated/<folder>/ with PHP execution disabled.
 */
final class CuratedMedia
{
    private const MAX_FILE_BYTES = 8 * 1024 * 1024; // 8 MB per image
    private const ALLOWED_MIME_EXT = [
        'image/jpeg' => 'jpg',
        'image/png' => 'png',
        'image/webp' => 'webp',
        'image/gif' => 'gif',
    ];

    /**
     * Resolves the web-accessible root directory (bingo/ on HostMonster, or web/ in repo).
     */
    public static function webRoot(): string
    {
        // Deployed layout: bingo/src/CuratedMedia.php -> webRoot is bingo/
        $parent = dirname(__DIR__);
        if (is_dir($parent . DIRECTORY_SEPARATOR . 'api')) {
            return $parent;
        }
        // Monorepo layout: backend/src/CuratedMedia.php -> webRoot is web/
        return dirname(__DIR__, 2) . DIRECTORY_SEPARATOR . 'web';
    }

    public static function curatedBaseDir(): string
    {
        return self::webRoot() . DIRECTORY_SEPARATOR . 'assets' . DIRECTORY_SEPARATOR . 'curated';
    }

    public static function ensureCuratedDir(string $folderSlug): string
    {
        $base = self::curatedBaseDir();
        if (!is_dir($base)) {
            if (!@mkdir($base, 0755, true) && !is_dir($base)) {
                Http::json(500, ['ok' => false, 'error' => 'Could not create assets/curated directory.']);
            }
        }

        // Write hardened .htaccess disabling script execution inside assets/curated/
        $hta = $base . DIRECTORY_SEPARATOR . '.htaccess';
        if (!is_file($hta)) {
            $rules = implode("\n", [
                'Options -Indexes -ExecCGI',
                '<IfModule mod_php.c>',
                '  php_flag engine off',
                '</IfModule>',
                '<IfModule mod_headers.c>',
                '  Header set X-Content-Type-Options "nosniff"',
                '  Header set Access-Control-Allow-Origin "*"',
                '</IfModule>',
                '<FilesMatch "\.(?i:php|phtml|phar|cgi|pl|py|sh|exe|html|htm|svg)$">',
                '  Require all denied',
                '</FilesMatch>',
                '',
            ]);
            @file_put_contents($hta, $rules);
        }

        $safeFolder = LibraryValidation::slugify($folderSlug, 'curated');
        $target = $base . DIRECTORY_SEPARATOR . $safeFolder;
        if (!is_dir($target)) {
            if (!@mkdir($target, 0755, true) && !is_dir($target)) {
                Http::json(500, ['ok' => false, 'error' => 'Could not create folder for curated images.']);
            }
        }
        return $target;
    }

    private static function sanitizeFilename(string $origName, string $ext): string
    {
        $base = pathinfo($origName, PATHINFO_FILENAME);
        $clean = preg_replace('/[^a-zA-Z0-9._-]+/', '-', $base) ?? '';
        $clean = trim($clean, '.-_');
        if ($clean === '') {
            $clean = 'img-' . bin2hex(random_bytes(4));
        }
        $clean = substr($clean, 0, 80);
        return $clean . '.' . $ext;
    }

    /**
     * Handles single or multi-file upload from $_FILES['files'] (or $_FILES['file']).
     *
     * @return array<int, array{filename: string, originalName: string, imageRef: string, size: int}>
     */
    public static function handleUpload(string $folderSlug): array
    {
        $safeFolder = LibraryValidation::slugify($folderSlug, 'curated');
        $targetDir = self::ensureCuratedDir($safeFolder);

        $normalized = [];
        if (isset($_FILES['files']) && is_array($_FILES['files']['name'])) {
            $count = count($_FILES['files']['name']);
            for ($i = 0; $i < $count; $i++) {
                $normalized[] = [
                    'name' => (string)$_FILES['files']['name'][$i],
                    'tmp_name' => (string)$_FILES['files']['tmp_name'][$i],
                    'error' => (int)$_FILES['files']['error'][$i],
                    'size' => (int)$_FILES['files']['size'][$i],
                ];
            }
        } elseif (isset($_FILES['file']) && is_array($_FILES['file'])) {
            $normalized[] = [
                'name' => (string)($_FILES['file']['name'] ?? ''),
                'tmp_name' => (string)($_FILES['file']['tmp_name'] ?? ''),
                'error' => (int)($_FILES['file']['error'] ?? UPLOAD_ERR_NO_FILE),
                'size' => (int)($_FILES['file']['size'] ?? 0),
            ];
        }

        if (empty($normalized)) {
            Http::json(400, ['ok' => false, 'error' => 'No image files received.']);
        }
        if (count($normalized) > 60) {
            Http::json(400, ['ok' => false, 'error' => 'Upload at most 60 images per batch.']);
        }

        $finfo = function_exists('finfo_open') ? @finfo_open(FILEINFO_MIME_TYPE) : false;
        $uploaded = [];

        foreach ($normalized as $f) {
            if ($f['error'] !== UPLOAD_ERR_OK || !is_uploaded_file($f['tmp_name'])) {
                continue;
            }
            if ($f['size'] <= 0 || $f['size'] > self::MAX_FILE_BYTES) {
                Http::json(400, ['ok' => false, 'error' => 'Image "' . $f['name'] . '" exceeds 8 MB limit.']);
            }

            // Magic-byte MIME verification (never trust client header/extension)
            $mime = '';
            if ($finfo !== false) {
                $detected = @finfo_file($finfo, $f['tmp_name']);
                if (is_string($detected)) {
                    $mime = strtolower(trim($detected));
                }
            }
            if ($mime === '' && function_exists('getimagesize')) {
                $info = @getimagesize($f['tmp_name']);
                if (is_array($info) && !empty($info['mime'])) {
                    $mime = strtolower((string)$info['mime']);
                }
            }
            if (!isset(self::ALLOWED_MIME_EXT[$mime])) {
                Http::json(400, ['ok' => false, 'error' => 'Unsupported image type for "' . $f['name'] . '". Only JPG, PNG, WebP, and GIF are allowed.']);
            }

            $ext = self::ALLOWED_MIME_EXT[$mime];
            $filename = self::sanitizeFilename($f['name'], $ext);
            $destPath = $targetDir . DIRECTORY_SEPARATOR . $filename;

            if (!@move_uploaded_file($f['tmp_name'], $destPath)) {
                Http::json(500, ['ok' => false, 'error' => 'Failed to save uploaded image "' . $filename . '".']);
            }
            @chmod($destPath, 0644);

            $uploaded[] = [
                'filename' => $filename,
                'originalName' => $f['name'],
                'imageRef' => 'assets/curated/' . $safeFolder . '/' . $filename,
                'size' => $f['size'],
            ];
        }

        if ($finfo !== false) {
            @finfo_close($finfo);
        }

        if (empty($uploaded)) {
            Http::json(400, ['ok' => false, 'error' => 'No valid image files were uploaded.']);
        }

        return $uploaded;
    }

    /**
     * Lists uploaded curated images inside a folder (or across all folders if empty).
     *
     * @return array<int, array{folder: string, filename: string, imageRef: string, size: int}>
     */
    public static function listImages(string $folderSlug = ''): array
    {
        $base = self::curatedBaseDir();
        if (!is_dir($base)) {
            return [];
        }

        $folders = [];
        if ($folderSlug !== '') {
            $safe = LibraryValidation::slugify($folderSlug, 'curated');
            if (is_dir($base . DIRECTORY_SEPARATOR . $safe)) {
                $folders[] = $safe;
            }
        } else {
            foreach (@scandir($base) ?: [] as $entry) {
                if ($entry === '.' || $entry === '..') {
                    continue;
                }
                if (is_dir($base . DIRECTORY_SEPARATOR . $entry)) {
                    $folders[] = $entry;
                }
            }
        }

        $out = [];
        foreach ($folders as $f) {
            $dir = $base . DIRECTORY_SEPARATOR . $f;
            foreach (@scandir($dir) ?: [] as $name) {
                if ($name === '.' || $name === '..' || !preg_match('/\.(?:jpe?g|png|webp|gif)$/i', $name)) {
                    continue;
                }
                $full = $dir . DIRECTORY_SEPARATOR . $name;
                if (!is_file($full)) {
                    continue;
                }
                $out[] = [
                    'folder' => $f,
                    'filename' => $name,
                    'imageRef' => 'assets/curated/' . $f . '/' . $name,
                    'size' => (int)@filesize($full),
                ];
            }
        }
        return $out;
    }
}
