<?php
declare(strict_types=1);

namespace BingoStudio;

/**
 * Authenticated AES-256-GCM encryption helper for secrets stored in site_settings.
 * Reads the 32-byte key from Config::get('app_encryption_key') (64-char hex string).
 */
final class Crypto
{
    private const PREFIX = 'enc:v1:';
    private const CIPHER = 'aes-256-gcm';
    private const IV_LEN = 12;
    private const TAG_LEN = 16;

    public static function hasEncryptionKey(): bool
    {
        $hex = trim((string)Config::get('app_encryption_key', ''));
        return strlen($hex) === 64 && ctype_xdigit($hex);
    }

    public static function generateKeyHex(): string
    {
        return bin2hex(random_bytes(32));
    }

    private static function rawKey(): string
    {
        if (!self::hasEncryptionKey()) {
            throw new \RuntimeException('Set app_encryption_key in config.php before saving secret credentials.');
        }
        $hex = trim((string)Config::get('app_encryption_key', ''));
        $bin = hex2bin($hex);
        if ($bin === false || strlen($bin) !== 32) {
            throw new \RuntimeException('Set app_encryption_key in config.php before saving secret credentials.');
        }
        return $bin;
    }

    public static function encrypt(string $plaintext): string
    {
        $key = self::rawKey();
        $iv = random_bytes(self::IV_LEN);
        $tag = '';
        $ciphertext = openssl_encrypt(
            $plaintext,
            self::CIPHER,
            $key,
            OPENSSL_RAW_DATA,
            $iv,
            $tag,
            '',
            self::TAG_LEN
        );
        if ($ciphertext === false || strlen($tag) !== self::TAG_LEN) {
            throw new \RuntimeException('Failed to encrypt secret value.');
        }
        return self::PREFIX . base64_encode($iv . $tag . $ciphertext);
    }

    public static function decrypt(?string $stored): ?string
    {
        if ($stored === null || $stored === '') {
            return null;
        }
        if (!str_starts_with($stored, self::PREFIX)) {
            return null;
        }
        if (!self::hasEncryptionKey()) {
            return null;
        }
        $raw = base64_decode(substr($stored, strlen(self::PREFIX)), true);
        if ($raw === false || strlen($raw) < (self::IV_LEN + self::TAG_LEN)) {
            return null;
        }
        $iv = substr($raw, 0, self::IV_LEN);
        $tag = substr($raw, self::IV_LEN, self::TAG_LEN);
        $ciphertext = substr($raw, self::IV_LEN + self::TAG_LEN);

        $plain = openssl_decrypt(
            $ciphertext,
            self::CIPHER,
            self::rawKey(),
            OPENSSL_RAW_DATA,
            $iv,
            $tag
        );
        return is_string($plain) ? $plain : null;
    }
}
