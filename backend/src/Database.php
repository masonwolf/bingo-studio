<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;

/**
 * Shared hardened PDO MySQL connection factory.
 * Uses native prepared statements, UTF8MB4, and strict error mode.
 */
final class Database
{
    private static ?PDO $pdo = null;

    public static function connection(): PDO
    {
        if (self::$pdo !== null) {
            return self::$pdo;
        }

        $host = (string)Config::get('db_host', 'localhost');
        $port = (int)Config::get('db_port', 3306);
        $name = (string)Config::get('db_name', '');
        $user = (string)Config::get('db_user', '');
        $pass = (string)Config::get('db_pass', '');
        $charset = (string)Config::get('db_charset', 'utf8mb4');

        if ($name === '' || $user === '') {
            throw new \RuntimeException('Database credentials are not configured.');
        }

        $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=%s', $host, $port, $name, $charset);
        self::$pdo = new PDO($dsn, $user, $pass, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_STRINGIFY_FETCHES => false,
        ]);

        return self::$pdo;
    }
}
