<?php
declare(strict_types=1);

namespace BingoStudio;

/**
 * HTTP request/response utilities for the versioned JSON API.
 */
final class Http
{
    public static function sendSecurityHeaders(): void
    {
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store, no-cache, must-revalidate');
        header('X-Content-Type-Options: nosniff');
        header('X-Frame-Options: SAMEORIGIN');
        header('Referrer-Policy: same-origin');
    }

    /**
     * @param array<string, mixed> $payload
     */
    public static function json(int $status, array $payload): never
    {
        http_response_code($status);
        echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }

    /**
     * @return array<string, mixed>
     */
    public static function readJsonBody(int $maxBytes = 2097152): array
    {
        $raw = file_get_contents('php://input');
        if ($raw === false || $raw === '') {
            return [];
        }
        if (strlen($raw) > $maxBytes) {
            self::json(413, ['ok' => false, 'error' => 'Request payload is too large.']);
        }
        $decoded = json_decode($raw, true);
        if (!is_array($decoded)) {
            self::json(400, ['ok' => false, 'error' => 'Invalid JSON request body.']);
        }
        return $decoded;
    }

    public static function method(): string
    {
        return strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    }

    public static function isHttps(): bool
    {
        if (!empty($_SERVER['HTTPS']) && strtolower((string)$_SERVER['HTTPS']) !== 'off') {
            return true;
        }
        if (isset($_SERVER['SERVER_PORT']) && (int)$_SERVER['SERVER_PORT'] === 443) {
            return true;
        }
        if (!empty($_SERVER['HTTP_X_FORWARDED_PROTO']) && strtolower((string)$_SERVER['HTTP_X_FORWARDED_PROTO']) === 'https') {
            return true;
        }
        return false;
    }

    public static function cookiePath(): string
    {
        $script = str_replace('\\', '/', (string)($_SERVER['SCRIPT_NAME'] ?? '/'));
        // Scope cookie to the parent app directory (e.g., /bingo/ when mounted at /bingo/api/v1/index.php)
        $pos = strpos($script, '/api/v1/');
        if ($pos !== false) {
            $base = substr($script, 0, $pos);
            return ($base === '' ? '/' : rtrim($base, '/') . '/');
        }
        $dir = dirname($script);
        if ($dir === '' || $dir === '.') {
            return '/';
        }
        return rtrim($dir, '/') . '/';
    }

    public static function authorizationHeader(): string
    {
        foreach (['HTTP_AUTHORIZATION', 'REDIRECT_HTTP_AUTHORIZATION'] as $k) {
            if (!empty($_SERVER[$k]) && is_string($_SERVER[$k])) {
                return trim($_SERVER[$k]);
            }
        }
        if (function_exists('getallheaders')) {
            $headers = getallheaders();
            if (is_array($headers)) {
                foreach ($headers as $name => $val) {
                    if (strtolower((string)$name) === 'authorization' && is_string($val)) {
                        return trim($val);
                    }
                }
            }
        }
        return '';
    }

    public static function header(string $name): string
    {
        $key = 'HTTP_' . strtoupper(str_replace('-', '_', $name));
        if (!empty($_SERVER[$key]) && is_string($_SERVER[$key])) {
            return trim($_SERVER[$key]);
        }
        return '';
    }

    public static function clientIpHash(): string
    {
        $ip = (string)($_SERVER['REMOTE_ADDR'] ?? 'unknown');
        $secret = (string)Config::get('app_secret', 'bingo-studio-fallback');
        return hash_hmac('sha256', $ip, $secret);
    }

    /**
     * Resolves clean route path such as "/auth/me" or "/admin/users".
     */
    public static function routePath(): string
    {
        if (isset($_GET['route']) && is_string($_GET['route']) && $_GET['route'] !== '') {
            $raw = $_GET['route'];
        } elseif (!empty($_SERVER['PATH_INFO']) && is_string($_SERVER['PATH_INFO'])) {
            $raw = $_SERVER['PATH_INFO'];
        } else {
            $uriPath = (string)parse_url((string)($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH);
            $scriptDir = rtrim(str_replace('\\', '/', dirname((string)($_SERVER['SCRIPT_NAME'] ?? ''))), '/');
            if ($scriptDir !== '' && str_starts_with($uriPath, $scriptDir)) {
                $raw = substr($uriPath, strlen($scriptDir));
            } else {
                $raw = $uriPath;
            }
        }

        $clean = '/' . trim((string)$raw, '/');
        if ($clean === '/index.php') {
            return '/';
        }
        return $clean;
    }
}
