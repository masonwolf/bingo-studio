<?php
declare(strict_types=1);

namespace BingoStudio;

/**
 * Pure-PHP RFC 6238 TOTP (Time-Based One-Time Password) helper.
 * Zero external dependencies. Compatible with Google Authenticator, Authy, 1Password, etc.
 */
final class Totp
{
    private const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    private const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    private const PERIOD_SECONDS = 30;
    private const DIGITS = 6;

    /**
     * Generates a cryptographically secure Base32 secret (default 20 bytes -> 32 chars).
     */
    public static function generateSecret(int $bytes = 20): string
    {
        if ($bytes < 10) {
            $bytes = 20;
        }
        return self::base32Encode(random_bytes($bytes));
    }

    /**
     * Encodes binary bytes to uppercase unpadded RFC 4648 Base32.
     */
    public static function base32Encode(string $bin): string
    {
        if ($bin === '') {
            return '';
        }
        $bits = '';
        $len = strlen($bin);
        for ($i = 0; $i < $len; $i++) {
            $bits .= str_pad(decbin(ord($bin[$i])), 8, '0', STR_PAD_LEFT);
        }
        $out = '';
        $bitLen = strlen($bits);
        for ($i = 0; $i < $bitLen; $i += 5) {
            $chunk = substr($bits, $i, 5);
            if (strlen($chunk) < 5) {
                $chunk = str_pad($chunk, 5, '0', STR_PAD_RIGHT);
            }
            $out .= self::BASE32_ALPHABET[bindec($chunk)];
        }
        return $out;
    }

    /**
     * Decodes uppercase/lowercase RFC 4648 Base32 (ignoring spaces, dashes, padding).
     */
    public static function base32Decode(string $b32): string
    {
        $clean = strtoupper(preg_replace('/[\s\-=]+/', '', $b32) ?? '');
        if ($clean === '') {
            return '';
        }
        $bits = '';
        $len = strlen($clean);
        for ($i = 0; $i < $len; $i++) {
            $pos = strpos(self::BASE32_ALPHABET, $clean[$i]);
            if ($pos === false) {
                return '';
            }
            $bits .= str_pad(decbin($pos), 5, '0', STR_PAD_LEFT);
        }
        $out = '';
        $bitLen = strlen($bits);
        for ($i = 0; $i + 8 <= $bitLen; $i += 8) {
            $out .= chr(bindec(substr($bits, $i, 8)));
        }
        return $out;
    }

    /**
     * Computes the 6-digit RFC 6238 HMAC-SHA1 TOTP code for a given Base32 secret & timestamp.
     */
    public static function getCode(string $secret, ?int $timestamp = null): string
    {
        $key = self::base32Decode($secret);
        if ($key === '') {
            return '';
        }
        $ts = $timestamp ?? time();
        $counter = (int)floor($ts / self::PERIOD_SECONDS);
        $counterBin = pack('N*', 0) . pack('N*', $counter);
        $hash = hash_hmac('sha1', $counterBin, $key, true);
        $offset = ord($hash[19]) & 0x0F;
        $truncated = (
            ((ord($hash[$offset]) & 0x7F) << 24) |
            ((ord($hash[$offset + 1]) & 0xFF) << 16) |
            ((ord($hash[$offset + 2]) & 0xFF) << 8) |
            (ord($hash[$offset + 3]) & 0xFF)
        );
        $otp = $truncated % (10 ** self::DIGITS);
        return str_pad((string)$otp, self::DIGITS, '0', STR_PAD_LEFT);
    }

    /**
     * Verifies a 6-digit TOTP code allowing +/- $window 30-second steps using constant-time comparison.
     */
    public static function verifyCode(string $secret, string $code, int $window = 1): bool
    {
        $clean = preg_replace('/[\s\-]+/', '', $code) ?? '';
        if (!preg_match('/^\d{6}$/', $clean)) {
            return false;
        }
        $key = self::base32Decode($secret);
        if ($key === '') {
            return false;
        }
        $now = time();
        $matched = false;
        for ($i = -$window; $i <= $window; $i++) {
            $expected = self::getCode($secret, $now + ($i * self::PERIOD_SECONDS));
            if ($expected !== '' && hash_equals($expected, $clean)) {
                $matched = true;
            }
        }
        return $matched;
    }

    /**
     * Builds a standard otpauth://totp/... URI for QR code rendering.
     */
    public static function buildOtpAuthUri(string $issuer, string $accountName, string $secret): string
    {
        $cleanIssuer = trim($issuer) !== '' ? trim($issuer) : 'Ultimate Bingo Party';
        $cleanAccount = trim($accountName) !== '' ? trim($accountName) : 'admin';
        $label = rawurlencode($cleanIssuer) . ':' . rawurlencode($cleanAccount);
        $query = http_build_query([
            'secret' => strtoupper(preg_replace('/[\s\-=]+/', '', $secret) ?? ''),
            'issuer' => $cleanIssuer,
            'algorithm' => 'SHA1',
            'digits' => self::DIGITS,
            'period' => self::PERIOD_SECONDS,
        ], '', '&', PHP_QUERY_RFC3986);
        return 'otpauth://totp/' . $label . '?' . $query;
    }

    /**
     * Generates one-time recovery codes formatted like ABCD-EFGH using an unambiguous alphabet.
     *
     * @return list<string>
     */
    public static function generateRecoveryCodes(int $count = 8): array
    {
        $alpha = self::RECOVERY_ALPHABET;
        $max = strlen($alpha) - 1;
        $codes = [];
        for ($i = 0; $i < $count; $i++) {
            $part1 = '';
            $part2 = '';
            for ($j = 0; $j < 4; $j++) {
                $part1 .= $alpha[random_int(0, $max)];
                $part2 .= $alpha[random_int(0, $max)];
            }
            $codes[] = $part1 . '-' . $part2;
        }
        return $codes;
    }

    /**
     * Normalizes (uppercase alphanumeric) and SHA-256 hashes a recovery code for storage/lookup.
     */
    public static function hashRecoveryCode(string $code): string
    {
        $norm = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $code) ?? '');
        return hash('sha256', $norm);
    }
}
