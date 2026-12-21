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

        // 2. Sibling secrets folder outside public_html on cPanel / shared hosts
        $docRoot = isset($_SERVER['DOCUMENT_ROOT']) ? (string)$_SERVER['DOCUMENT_ROOT'] : '';
        if ($docRoot !== '') {
            $realDocRoot = realpath($docRoot) ?: $docRoot;
            $parentOfWebroot = dirname(rtrim($realDocRoot, "/\\"));
            $candidates[] = $parentOfWebroot . DIRECTORY_SEPARATOR . 'bingo-secrets' . DIRECTORY_SEPARATOR . 'config.php';
            // Also check one level higher if deployed under a subdomain document root inside public_html/
            $grandParent = dirname($parentOfWebroot);
            if ($grandParent !== $parentOfWebroot) {
                $candidates[] = $grandParent . DIRECTORY_SEPARATOR . 'bingo-secrets' . DIRECTORY_SEPARATOR . 'config.php';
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
            if (is_file($path) && is_readable($path)) {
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
