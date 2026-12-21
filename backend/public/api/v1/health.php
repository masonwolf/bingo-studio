<?php
declare(strict_types=1);

/**
 * Bingo Studio — Milestone 0 Health & MySQL Connectivity Smoke Test
 *
 * Returns JSON without exposing credentials, hostnames, or stack traces.
 */

require_once __DIR__ . '/bootstrap.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate');
header('X-Content-Type-Options: nosniff');

use BingoStudio\Database;

$payload = [
    'ok' => true,
    'service' => 'bingo-studio-api',
    'apiVersion' => 'v1',
    'phpVersion' => PHP_VERSION,
    'database' => 'untested',
    'tables' => 0,
];

try {
    $pdo = Database::connection();
    $row = $pdo->query('SELECT 1 AS alive')->fetch();
    $payload['database'] = ($row && (int)$row['alive'] === 1) ? 'connected' : 'error';
    $tbls = $pdo->query('SHOW TABLES')->fetchAll();
    $payload['tables'] = is_array($tbls) ? count($tbls) : 0;
    http_response_code(200);
} catch (\Throwable $e) {
    error_log('[bingo-studio health] ' . $e->getMessage());
    $payload['ok'] = false;
    $payload['database'] = 'unavailable';
    http_response_code(503);
}

echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
