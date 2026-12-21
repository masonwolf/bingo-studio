<?php
declare(strict_types=1);

namespace BingoStudio;

/**
 * Loads runtime configuration strictly from outside public_html in production,
 * falling back to gitignored backend/config.local.php for local development.
 */
final class Config
{
    /** @var array<string, mixed>|null */
    private static ?array $cache = null;

    /**
     * @return array<string, mixed>
     */
    public static function load(): array
    {
        if (self::$cache !== null) {
            return self::$cache;
        }

        $candidates = [];

        // 1. Explicit environment override (e.g., Apache SetEnv BINGO_CONFIG_PATH)
        $envPath = getenv('BINGO_CONFIG_PATH');
        if (is_string($envPath) && $envPath !== '') {
            $candidates[] = $envPath;
        }

        // 2. Walk up from DOCUMENT_ROOT and __DIR__ to find sibling bingo-secrets/config.php outside public_html
        $roots = [];
        if (!empty($_SERVER['DOCUMENT_ROOT'])) {
            $roots[] = (string)$_SERVER['DOCUMENT_ROOT'];
        }
        $roots[] = __DIR__;

        foreach ($roots as $start) {
            $dir = rtrim($start, "/\\");
            for ($depth = 0; $depth < 6; $depth++) {
                $parent = dirname($dir);
                if ($parent === '' || $parent === $dir) {
                    break;
                }
                $candidates[] = $parent . DIRECTORY_SEPARATOR . 'bingo-secrets' . DIRECTORY_SEPARATOR . 'config.php';
                $dir = $parent;
            }
        }

        // 3. Home directory lookup (works in CLI & cPanel PHP-FPM)
        $home = getenv('HOME');
        if (is_string($home) && $home !== '') {
            $candidates[] = rtrim($home, "/\\") . DIRECTORY_SEPARATOR . 'bingo-secrets' . DIRECTORY_SEPARATOR . 'config.php';
        }

        // 4. Local development fallback (gitignored)
        $candidates[] = dirname(__DIR__) . DIRECTORY_SEPARATOR . 'config.local.php';

        foreach (array_unique($candidates) as $path) {
            if (@is_file($path) && @is_readable($path)) {
                $loaded = require $path;
                if (is_array($loaded)) {
                    self::$cache = $loaded;
                    return self::$cache;
                }
            }
        }

        throw new \RuntimeException(
            'Bingo Studio configuration file not found. Place config.php in bingo-secrets/ outside public_html (or backend/config.local.php for local dev).'
        );
    }

    public static function get(string $key, mixed $default = null): mixed
    {
        $cfg = self::load();
        return array_key_exists($key, $cfg) ? $cfg[$key] : $default;
    }
}
