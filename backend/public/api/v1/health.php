<?php
declare(strict_types=1);

/**
 * Bingo Studio — Milestone 0 Health & MySQL Connectivity Smoke Test
 *
 * Returns JSON without exposing credentials, hostnames, or stack traces.
 */

@ini_set('display_errors', '0');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate');
header('X-Content-Type-Options: nosniff');

require_once dirname(__DIR__, 3) . '/src/Config.php';
require_once dirname(__DIR__, 3) . '/src/Database.php';

use BingoStudio\Database;

$payload = [
    'ok' => true,
    'service' => 'bingo-studio-api',
    'apiVersion' => 'v1',
    'phpVersion' => PHP_VERSION,
    'database' => 'untested',
];

try {
    $pdo = Database::connection();
    $row = $pdo->query('SELECT 1 AS alive')->fetch();
    $payload['database'] = ($row && (int)$row['alive'] === 1) ? 'connected' : 'error';
    http_response_code(200);
} catch (\Throwable $e) {
    error_log('[bingo-studio health] ' . $e->getMessage());
    $payload['ok'] = false;
    $payload['database'] = 'unavailable';
    http_response_code(503);
}

echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
