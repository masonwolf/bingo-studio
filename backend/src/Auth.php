<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;

/**
 * Unified multi-user authentication & authorization service.
 * Supports:
 *  - HttpOnly PHP session cookies + CSRF token (Web Studio & Owner Admin)
 *  - Hashed revocable Bearer API tokens in user_api_tokens (Native Android App)
 *  - First-user Owner bootstrap (first account created when users table is empty becomes role='owner')
 *  - MySQL sliding-window login rate limiting
 */
final class Auth
{
    public const SESSION_NAME = 'BINGO_STUDIO_SESS';
    public const RATE_WINDOW_SECONDS = 900; // 15 minutes
    public const RATE_MAX_ATTEMPTS = 8;

    private static bool $sessionStarted = false;
    /** @var array<string, mixed>|null */
    private static ?array $cachedContext = null;

    public static function startSession(): void
    {
        if (self::$sessionStarted || session_status() === PHP_SESSION_ACTIVE) {
            self::$sessionStarted = true;
            return;
        }
        @ini_set('session.use_only_cookies', '1');
        @ini_set('session.use_strict_mode', '1');
        session_name(self::SESSION_NAME);
        session_set_cookie_params([
            'lifetime' => 0,
            'path' => Http::cookiePath(),
            'secure' => Http::isHttps(),
            'httponly' => true,
            'samesite' => 'Lax',
        ]);
        @session_start();
        self::$sessionStarted = true;
    }

    public static function ensureCsrfToken(): string
    {
        self::startSession();
        if (empty($_SESSION['csrf_token']) || !is_string($_SESSION['csrf_token'])) {
            $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
        }
        return $_SESSION['csrf_token'];
    }

    public static function hashToken(string $rawToken): string
    {
        $secret = (string)Config::get('app_secret', '');
        if ($secret === '') {
            throw new \RuntimeException('app_secret is not configured.');
        }
        return hash_hmac('sha256', $rawToken, $secret);
    }

    public static function hashPassword(string $password): string
    {
        if (defined('PASSWORD_ARGON2ID')) {
            return password_hash($password, PASSWORD_ARGON2ID);
        }
        return password_hash($password, PASSWORD_BCRYPT, ['cost' => 12]);
    }

    public static function needsOwnerSetup(PDO $pdo): bool
    {
        $count = (int)$pdo->query('SELECT COUNT(*) FROM users')->fetchColumn();
        return $count === 0;
    }

    /**
     * Resolves current authentication context (Bearer token OR web session).
     *
     * @return array{authenticated: bool, authMode: string, user: array<string, mixed>|null, tokenId: int|null}
     */
    public static function context(PDO $pdo): array
    {
        if (self::$cachedContext !== null) {
            return self::$cachedContext;
        }

        // 1. Check Authorization: Bearer <token> (Android / API clients)
        $authHeader = Http::authorizationHeader();
        if (preg_match('/^Bearer\s+(.+)$/i', $authHeader, $m)) {
            $rawToken = trim($m[1]);
            if ($rawToken !== '') {
                $hash = self::hashToken($rawToken);
                $stmt = $pdo->prepare(
                    'SELECT t.id AS token_id, t.last_used_at, t.expires_at, u.*
                     FROM user_api_tokens t
                     INNER JOIN users u ON u.id = t.user_id
                     WHERE t.token_hash = :hash
                       AND t.revoked_at IS NULL
                       AND (t.expires_at IS NULL OR t.expires_at > UTC_TIMESTAMP())
                     LIMIT 1'
                );
                $stmt->execute([':hash' => $hash]);
                $row = $stmt->fetch();
                if (is_array($row)) {
                    if ($row['status'] !== 'active') {
                        Http::json(403, ['ok' => false, 'error' => 'This account has been suspended. Please contact the administrator.']);
                    }
                    // Throttled update of last_used_at (at most once per 60s)
                    $lastUsed = !empty($row['last_used_at']) ? strtotime((string)$row['last_used_at'] . ' UTC') : 0;
                    if (time() - $lastUsed >= 60) {
                        $upd = $pdo->prepare('UPDATE user_api_tokens SET last_used_at = UTC_TIMESTAMP() WHERE id = :id');
                        $upd->execute([':id' => (int)$row['token_id']]);
                    }
                    $tokenId = (int)$row['token_id'];
                    self::$cachedContext = [
                        'authenticated' => true,
                        'authMode' => 'bearer',
                        'user' => self::publicUser($row),
                        'tokenId' => $tokenId,
                    ];
                    return self::$cachedContext;
                }
            }
            // Explicit Bearer header was invalid
            Http::json(401, ['ok' => false, 'error' => 'Invalid or revoked API token. Please sign in again.']);
        }

        // 2. Fallback to Web Session Cookie
        self::startSession();
        $sessionUserId = isset($_SESSION['user_id']) ? (int)$_SESSION['user_id'] : 0;
        if ($sessionUserId > 0) {
            $stmt = $pdo->prepare('SELECT * FROM users WHERE id = :id LIMIT 1');
            $stmt->execute([':id' => $sessionUserId]);
            $row = $stmt->fetch();
            if (is_array($row) && $row['status'] === 'active') {
                self::$cachedContext = [
                    'authenticated' => true,
                    'authMode' => 'session',
                    'user' => self::publicUser($row),
                    'tokenId' => null,
                ];
                return self::$cachedContext;
            }
            // User was deleted or suspended -> immediately invalidate web session
            self::destroySession();
        }

        self::$cachedContext = [
            'authenticated' => false,
            'authMode' => 'none',
            'user' => null,
            'tokenId' => null,
        ];
        return self::$cachedContext;
    }

    /**
     * Requires an authenticated active user. Enforces CSRF on cookie-authenticated mutations.
     *
     * @return array<string, mixed> Public user array
     */
    public static function requireUser(PDO $pdo, bool $requireCsrf = false): array
    {
        $ctx = self::context($pdo);
        if (!$ctx['authenticated'] || $ctx['user'] === null) {
            Http::json(401, ['ok' => false, 'error' => 'Authentication required. Please sign in.']);
        }
        if ($requireCsrf && $ctx['authMode'] === 'session') {
            $expected = self::ensureCsrfToken();
            $provided = Http::header('X-CSRF-Token');
            if ($provided === '' || !hash_equals($expected, $provided)) {
                Http::json(403, ['ok' => false, 'error' => 'Invalid or missing CSRF token. Refresh the page and try again.']);
            }
        }
        return $ctx['user'];
    }

    /**
     * Returns true if the user has role='owner' or role='admin'.
     *
     * @param array<string, mixed>|null $user
     */
    public static function isAdmin(?array $user): bool
    {
        return is_array($user) && in_array((string)($user['role'] ?? ''), ['owner', 'admin'], true);
    }

    /**
     * Requires an authenticated user with role='owner' or role='admin' AND TOTP 2FA enabled.
     *
     * @return array<string, mixed>
     */
    public static function requireAdmin(PDO $pdo, bool $requireCsrf = false): array
    {
        $user = self::requireUser($pdo, $requireCsrf);
        if (!self::isAdmin($user)) {
            Http::json(403, ['ok' => false, 'error' => 'Administrator access required.']);
        }
        if (empty($user['totpEnabled'])) {
            Http::json(403, [
                'ok' => false,
                'requires2faSetup' => true,
                'error' => 'Two-factor authentication setup is required for admin accounts.',
            ]);
        }
        return $user;
    }

    /**
     * Encrypts a TOTP secret using AES-256-GCM when app_encryption_key is configured,
     * otherwise returns the raw Base32 secret so self-hosted installs without a key keep working.
     */
    public static function encryptSecretIfPossible(string $plain): string
    {
        if (Crypto::hasEncryptionKey()) {
            return Crypto::encrypt($plain);
        }
        return $plain;
    }

    /**
     * Transparently decrypts enc:v1:... TOTP secrets or returns raw Base32 values.
     */
    public static function decryptSecretIfNeeded(?string $stored): ?string
    {
        if ($stored === null || $stored === '') {
            return null;
        }
        if (str_starts_with($stored, 'enc:v1:')) {
            return Crypto::decrypt($stored);
        }
        return $stored;
    }

    /**
     * Creates a 10-minute single-use 2FA challenge token and returns the raw token.
     */
    public static function createTwoFactorChallenge(
        PDO $pdo,
        int $userId,
        string $channel = 'web',
        ?string $deviceName = null
    ): string {
        $pdo->exec('DELETE FROM auth_2fa_challenges WHERE expires_at <= UTC_TIMESTAMP()');
        $raw = '2fa_' . bin2hex(random_bytes(32));
        $hash = hash('sha256', $raw);
        $cleanChannel = ($channel === 'api') ? 'api' : 'web';
        $cleanDevice = ($deviceName !== null && trim($deviceName) !== '')
            ? mb_substr(trim($deviceName), 0, 120)
            : null;
        $stmt = $pdo->prepare(
            'INSERT INTO auth_2fa_challenges (token_hash, user_id, channel, device_name, expires_at)
             VALUES (:hash, :uid, :channel, :dev, UTC_TIMESTAMP() + INTERVAL 10 MINUTE)'
        );
        $stmt->execute([
            ':hash' => $hash,
            ':uid' => $userId,
            ':channel' => $cleanChannel,
            ':dev' => $cleanDevice,
        ]);
        return $raw;
    }

    /**
     * Validates a 2FA challenge token + TOTP or recovery code, deletes the challenge on success,
     * and returns the verified channel, deviceName, and raw user row.
     *
     * @return array{channel: string, deviceName: string|null, user: array<string, mixed>, usedRecoveryCode: bool}
     */
    public static function verifyAndConsumeTwoFactorChallenge(
        PDO $pdo,
        string $challengeToken,
        string $code
    ): array {
        self::checkRateLimit($pdo);

        $challengeToken = trim($challengeToken);
        $code = trim($code);
        if ($challengeToken === '' || $code === '') {
            Http::json(400, ['ok' => false, 'error' => 'Verification challenge and code are required.']);
        }

        $pdo->exec('DELETE FROM auth_2fa_challenges WHERE expires_at <= UTC_TIMESTAMP()');

        $hash = hash('sha256', $challengeToken);
        $stmt = $pdo->prepare(
            'SELECT c.token_hash, c.channel, c.device_name, u.*
             FROM auth_2fa_challenges c
             INNER JOIN users u ON u.id = c.user_id
             WHERE c.token_hash = :hash AND c.expires_at > UTC_TIMESTAMP()
             LIMIT 1'
        );
        $stmt->execute([':hash' => $hash]);
        $row = $stmt->fetch();

        if (!is_array($row)) {
            Http::json(401, ['ok' => false, 'error' => 'Verification session expired. Please sign in again.']);
        }
        if (($row['status'] ?? '') !== 'active') {
            $del = $pdo->prepare('DELETE FROM auth_2fa_challenges WHERE token_hash = :hash');
            $del->execute([':hash' => $hash]);
            Http::json(403, ['ok' => false, 'error' => 'This account has been suspended. Please contact the administrator.']);
        }

        $secret = self::decryptSecretIfNeeded(isset($row['totp_secret']) ? (string)$row['totp_secret'] : null);
        $verified = false;
        $usedRecoveryCode = false;

        if ($secret !== null && $secret !== '' && Totp::verifyCode($secret, $code, 1)) {
            $verified = true;
        } else {
            // Try one-time recovery codes
            $hashesJson = isset($row['totp_recovery_hashes_json']) ? (string)$row['totp_recovery_hashes_json'] : '';
            $hashes = $hashesJson !== '' ? json_decode($hashesJson, true) : null;
            if (is_array($hashes) && count($hashes) > 0) {
                $candidate = Totp::hashRecoveryCode($code);
                $remaining = [];
                foreach ($hashes as $h) {
                    if (!$verified && is_string($h) && hash_equals($h, $candidate)) {
                        $verified = true;
                        $usedRecoveryCode = true;
                        continue;
                    }
                    $remaining[] = $h;
                }
                if ($usedRecoveryCode) {
                    $updRec = $pdo->prepare('UPDATE users SET totp_recovery_hashes_json = :json WHERE id = :id');
                    $updRec->execute([
                        ':json' => json_encode(array_values($remaining)),
                        ':id' => (int)$row['id'],
                    ]);
                    $row['totp_recovery_hashes_json'] = json_encode(array_values($remaining));
                }
            }
        }

        if (!$verified) {
            self::recordFailedAttempt($pdo);
            Http::json(401, ['ok' => false, 'error' => 'Invalid authentication or recovery code.']);
        }

        self::clearFailedAttempts($pdo);
        $del = $pdo->prepare('DELETE FROM auth_2fa_challenges WHERE token_hash = :hash');
        $del->execute([':hash' => $hash]);

        $updLogin = $pdo->prepare('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = :id');
        $updLogin->execute([':id' => (int)$row['id']]);
        $row['last_login_at'] = gmdate('Y-m-d H:i:s');

        return [
            'channel' => (string)$row['channel'],
            'deviceName' => $row['device_name'] !== null ? (string)$row['device_name'] : null,
            'user' => $row,
            'usedRecoveryCode' => $usedRecoveryCode,
        ];
    }

    /**
     * Requires an authenticated user with role='owner'.
     *
     * @return array<string, mixed>
     */
    public static function requireOwner(PDO $pdo, bool $requireCsrf = false): array
    {
        $user = self::requireUser($pdo, $requireCsrf);
        if (($user['role'] ?? 'user') !== 'owner') {
            Http::json(403, ['ok' => false, 'error' => 'Owner administrator access required.']);
        }
        return $user;
    }

    /**
     * Returns the absolute path to the private bingo-studio-pro plugin bootstrap file
     * when installed, or null otherwise.
     * In production, backend/src deploys to src/, so dirname(__DIR__) resolves to
     * public_html/website_ac9e75bb/ (and bingo-studio/backend/ locally).
     */
    public static function proPluginBootstrapPath(): ?string
    {
        $path = dirname(__DIR__) . '/plugins/pro/bootstrap.php';
        return is_file($path) ? $path : null;
    }

    /**
     * Returns true when the private bingo-studio-pro plugin is installed.
     */
    public static function proTiersEnabled(): bool
    {
        return self::proPluginBootstrapPath() !== null;
    }

    /**
     * Returns true if the user has Pro entitlements (always true when Pro plugin is absent;
     * Owner accounts are always Pro).
     *
     * @param array<string, mixed> $user
     */
    public static function isProUser(array $user): bool
    {
        if (!self::proTiersEnabled()) {
            return true;
        }
        if (($user['role'] ?? 'user') === 'owner') {
            return true;
        }
        return ($user['plan'] ?? 'free') === 'pro';
    }

    /**
     * Returns true if the user is authorized to charge for digital bingo cards
     * (always true for owner/admin accounts; otherwise requires users.can_sell_cards = 1).
     * Independent of Free/Pro tiers.
     *
     * @param array<string, mixed>|null $user
     */
    public static function canSellCards(?array $user): bool
    {
        if (!is_array($user)) {
            return false;
        }
        return self::isAdmin($user) || !empty($user['can_sell_cards']) || !empty($user['canSellCards']);
    }

    /**
     * @param array<string, mixed> $row
     * @return array<string, mixed>
     */
    public static function publicUser(array $row): array
    {
        $proTiersEnabled = self::proTiersEnabled();
        $role = (string)($row['role'] ?? 'user');
        $plan = ($role === 'owner') ? 'pro' : ((($row['plan'] ?? 'free') === 'pro') ? 'pro' : 'free');
        $isPro = !$proTiersEnabled || ($plan === 'pro');
        $canSellCards = self::canSellCards($row);

        $disp = null;
        if (!empty($row['display_settings_json']) && is_string($row['display_settings_json'])) {
            $parsed = json_decode($row['display_settings_json'], true);
            if (is_array($parsed)) {
                $disp = $parsed;
            }
        }
        return [
            'id' => (int)$row['id'],
            'email' => (string)$row['email'],
            'username' => (string)$row['username'],
            'role' => $role,
            'isAdmin' => self::isAdmin($row),
            'canSellCards' => $canSellCards,
            'totpEnabled' => !empty($row['totp_enabled']),
            'requires2faSetup' => self::isAdmin($row) && empty($row['totp_enabled']),
            'plan' => $plan,
            'planPurchasedAt' => $row['plan_purchased_at'] ?? null,
            'proTiersEnabled' => $proTiersEnabled,
            'isPro' => $isPro,
            'entitlements' => [
                'isPro' => $isPro,
                'showStudioAds' => $proTiersEnabled && !$isPro,
                'canPrintPaperCards' => $isPro,
                'canSellDigitalCards' => $canSellCards,
            ],
            'status' => (string)$row['status'],
            'maxLibraries' => (int)$row['max_libraries'],
            'displaySettings' => self::normalizeDisplaySettings($disp, $canSellCards),
            'stripeOnboardingComplete' => !empty($row['stripe_onboarding_complete']),
            'emailVerifiedAt' => $row['email_verified_at'] ?? null,
            'lastLoginAt' => $row['last_login_at'] ?? null,
            'createdAt' => $row['created_at'] ?? null,
        ];
    }

    /**
     * Whitelists & normalizes global Audience Display preferences.
     * Note: Audience Display title always comes from the active library name (never stored here).
     *
     * @param array<string, mixed>|null $raw
     * @return array<string, mixed>
     */
    public static function normalizeDisplaySettings(?array $raw, bool $canSellDigitalCards = true): array
    {
        $in = is_array($raw) ? $raw : [];
        $theme = in_array(($in['theme'] ?? 'dark'), ['dark', 'light', 'hall'], true) ? (string)$in['theme'] : 'dark';
        $imageFit = in_array(($in['imageFit'] ?? 'cover'), ['cover', 'contain'], true) ? (string)$in['imageFit'] : 'cover';
        $bfs = isset($in['boardFontScale']) ? (float)$in['boardFontScale'] : 1.0;
        $bfs = max(0.5, min(2.0, round($bfs, 2)));
        $speed = isset($in['bingoFlashSpeed']) ? (float)$in['bingoFlashSpeed'] : 0.65;
        $speed = max(0.15, min(3.0, round($speed, 2)));

        $hexColor = static function (mixed $val, string $fallback): string {
            $s = is_string($val) ? trim($val) : '';
            return preg_match('/^#[0-9a-fA-F]{6}$/', $s) ? strtolower($s) : $fallback;
        };

        $bingoMsg = isset($in['bingoMessage']) ? trim((string)$in['bingoMessage']) : 'BINGO';
        if ($bingoMsg === '') {
            $bingoMsg = 'BINGO';
        }
        $bingoMsg = mb_substr($bingoMsg, 0, 40);

        $noBingoMsg = isset($in['noBingoMessage']) ? trim((string)$in['noBingoMessage']) : 'No Bingo';
        if ($noBingoMsg === '') {
            $noBingoMsg = 'No Bingo';
        }
        $noBingoMsg = mb_substr($noBingoMsg, 0, 40);

        $priceCents = isset($in['cardPriceCents']) ? (int)$in['cardPriceCents'] : 0;
        if (!$canSellDigitalCards || $priceCents <= 0) {
            $priceCents = 0;
        } elseif ($priceCents < SessionRepo::MIN_PAID_CARD_PRICE_CENTS) {
            $priceCents = SessionRepo::MIN_PAID_CARD_PRICE_CENTS; // Minimum $1.00 for paid cards
        } elseif ($priceCents > 50000) {
            $priceCents = 50000;
        }

        $maxCards = isset($in['maxCardsPerPlayer']) ? (int)$in['maxCardsPerPlayer'] : 1;
        $maxCards = max(1, min(20, $maxCards));

        $rawCastId = isset($in['castAppId']) ? strtoupper(preg_replace('/[^A-Za-z0-9]/', '', (string)$in['castAppId']) ?? '') : '';
        $castAppId = (strlen($rawCastId) >= 6 && strlen($rawCastId) <= 16) ? $rawCastId : '';

        return [
            'theme' => $theme,
            'imageFit' => $imageFit,
            'boardFontScale' => $bfs,
            'showNumberOnOverlay' => array_key_exists('showNumberOnOverlay', $in) ? (bool)$in['showNumberOnOverlay'] : true,
            'includeCurrentInHistory' => array_key_exists('includeCurrentInHistory', $in) ? (bool)$in['includeCurrentInHistory'] : true,
            'enableBingoFlash' => array_key_exists('enableBingoFlash', $in) ? (bool)$in['enableBingoFlash'] : true,
            'bingoMessage' => $bingoMsg,
            'bingoColor' => $hexColor($in['bingoColor'] ?? null, '#fbbf24'),
            'bingoFlashSpeed' => $speed,
            'noBingoMessage' => $noBingoMsg,
            'noBingoColor' => $hexColor($in['noBingoColor'] ?? null, '#f87171'),
            'cardPriceCents' => $priceCents,
            'maxCardsPerPlayer' => $maxCards,
            'castAppId' => $castAppId,
        ];
    }

    public static function checkRateLimit(PDO $pdo): void
    {
        $ipHash = Http::clientIpHash();
        // Periodically prune old attempts
        $pdo->exec('DELETE FROM login_attempts WHERE attempted_at < (UTC_TIMESTAMP() - INTERVAL 1 HOUR)');

        $stmt = $pdo->prepare(
            'SELECT COUNT(*) AS cnt, MIN(attempted_at) AS oldest
             FROM login_attempts
             WHERE ip_hash = :ip AND attempted_at >= (UTC_TIMESTAMP() - INTERVAL 15 MINUTE)'
        );
        $stmt->execute([':ip' => $ipHash]);
        $row = $stmt->fetch();
        $cnt = (int)($row['cnt'] ?? 0);
        if ($cnt >= self::RATE_MAX_ATTEMPTS) {
            $oldestTs = !empty($row['oldest']) ? strtotime((string)$row['oldest'] . ' UTC') : time();
            $retryAfter = max(30, ($oldestTs + self::RATE_WINDOW_SECONDS) - time());
            header('Retry-After: ' . $retryAfter);
            Http::json(429, [
                'ok' => false,
                'error' => 'Too many failed login attempts. Please wait ' . ceil($retryAfter / 60) . ' minute(s) and try again.',
                'retryAfter' => $retryAfter,
            ]);
        }
    }

    public static function recordFailedAttempt(PDO $pdo): void
    {
        $stmt = $pdo->prepare('INSERT INTO login_attempts (ip_hash, attempted_at) VALUES (:ip, UTC_TIMESTAMP())');
        $stmt->execute([':ip' => Http::clientIpHash()]);
    }

    public static function clearFailedAttempts(PDO $pdo): void
    {
        $stmt = $pdo->prepare('DELETE FROM login_attempts WHERE ip_hash = :ip');
        $stmt->execute([':ip' => Http::clientIpHash()]);
    }

    public static function shouldRequireEmailConfirmation(PDO $pdo): bool
    {
        $branding = SettingsRepo::getPublicBranding($pdo);
        return !empty($branding['requireEmailConfirmation']) && Mailer::isConfigured($pdo);
    }

    public static function createPasswordResetToken(PDO $pdo, int $userId): string
    {
        $pdo->exec('DELETE FROM password_reset_tokens WHERE expires_at <= UTC_TIMESTAMP()');
        $raw = 'pw_' . bin2hex(random_bytes(32));
        $hash = hash('sha256', $raw);
        $stmt = $pdo->prepare(
            'INSERT INTO password_reset_tokens (token_hash, user_id, expires_at)
             VALUES (:hash, :uid, UTC_TIMESTAMP() + INTERVAL 30 MINUTE)'
        );
        $stmt->execute([':hash' => $hash, ':uid' => $userId]);
        return $raw;
    }

    public static function resetPasswordWithToken(PDO $pdo, string $rawToken, string $newPassword): void
    {
        $rawToken = trim($rawToken);
        if ($rawToken === '') {
            Http::json(400, ['ok' => false, 'error' => 'Reset token is required.']);
        }
        if (strlen($newPassword) < 8 || strlen($newPassword) > 128) {
            Http::json(400, ['ok' => false, 'error' => 'New password must be at least 8 characters long.']);
        }
        $hash = hash('sha256', $rawToken);
        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare(
                'SELECT token_hash, user_id FROM password_reset_tokens
                 WHERE token_hash = :hash AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()
                 LIMIT 1 FOR UPDATE'
            );
            $stmt->execute([':hash' => $hash]);
            $row = $stmt->fetch();
            if (!is_array($row)) {
                $pdo->rollBack();
                Http::json(400, ['ok' => false, 'error' => 'This password reset link is invalid or has expired.']);
            }
            $uid = (int)$row['user_id'];
            $updPw = $pdo->prepare('UPDATE users SET password_hash = :pw WHERE id = :uid');
            $updPw->execute([':pw' => self::hashPassword($newPassword), ':uid' => $uid]);

            $mark = $pdo->prepare('UPDATE password_reset_tokens SET used_at = UTC_TIMESTAMP() WHERE token_hash = :hash');
            $mark->execute([':hash' => $hash]);

            $rev = $pdo->prepare('DELETE FROM user_api_tokens WHERE user_id = :uid');
            $rev->execute([':uid' => $uid]);

            $pdo->commit();

            // Destroy current web session if it belongs to this user
            self::startSession();
            if (isset($_SESSION['user_id']) && (int)$_SESSION['user_id'] === $uid) {
                self::destroySession();
            }
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    public static function createEmailVerificationToken(PDO $pdo, int $userId): string
    {
        $pdo->exec('DELETE FROM email_verification_tokens WHERE expires_at <= UTC_TIMESTAMP()');
        $raw = 'ev_' . bin2hex(random_bytes(32));
        $hash = hash('sha256', $raw);
        $stmt = $pdo->prepare(
            'INSERT INTO email_verification_tokens (token_hash, user_id, expires_at)
             VALUES (:hash, :uid, UTC_TIMESTAMP() + INTERVAL 24 HOUR)'
        );
        $stmt->execute([':hash' => $hash, ':uid' => $userId]);
        return $raw;
    }

    public static function verifyEmailWithToken(PDO $pdo, string $rawToken): void
    {
        $rawToken = trim($rawToken);
        if ($rawToken === '') {
            Http::json(400, ['ok' => false, 'error' => 'Verification token is required.']);
        }
        $hash = hash('sha256', $rawToken);
        $pdo->beginTransaction();
        try {
            $stmt = $pdo->prepare(
                'SELECT token_hash, user_id FROM email_verification_tokens
                 WHERE token_hash = :hash AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()
                 LIMIT 1 FOR UPDATE'
            );
            $stmt->execute([':hash' => $hash]);
            $row = $stmt->fetch();
            if (!is_array($row)) {
                $pdo->rollBack();
                Http::json(400, ['ok' => false, 'error' => 'This email confirmation link is invalid or has expired.']);
            }
            $uid = (int)$row['user_id'];
            $upd = $pdo->prepare('UPDATE users SET email_verified_at = COALESCE(email_verified_at, UTC_TIMESTAMP()) WHERE id = :uid');
            $upd->execute([':uid' => $uid]);

            $mark = $pdo->prepare('UPDATE email_verification_tokens SET used_at = UTC_TIMESTAMP() WHERE token_hash = :hash');
            $mark->execute([':hash' => $hash]);

            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    /**
     * Creates a new user account. The very first user in an empty database is promoted to role='owner'.
     *
     * @return array<string, mixed> Raw DB row of created user
     */
    public static function registerUser(PDO $pdo, string $email, string $username, string $password, bool $markUnverified = false): array
    {
        $email = strtolower(trim($email));
        $username = trim($username);

        if (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 250) {
            Http::json(400, ['ok' => false, 'error' => 'Please enter a valid email address.']);
        }
        if (!preg_match('/^[a-zA-Z0-9._-]{3,40}$/', $username)) {
            Http::json(400, ['ok' => false, 'error' => 'Username must be 3–40 characters (letters, numbers, ., _, -).']);
        }
        if (strlen($password) < 8 || strlen($password) > 128) {
            Http::json(400, ['ok' => false, 'error' => 'Password must be at least 8 characters long.']);
        }

        $hash = self::hashPassword($password);
        $defaultDisplay = json_encode(self::normalizeDisplaySettings(null), JSON_UNESCAPED_SLASHES);

        $pdo->beginTransaction();
        try {
            // Check existing email/username inside transaction
            $dup = $pdo->prepare('SELECT email, username FROM users WHERE email = :email OR LOWER(username) = LOWER(:uname) LIMIT 1 FOR UPDATE');
            $dup->execute([':email' => $email, ':uname' => $username]);
            $existing = $dup->fetch();
            if (is_array($existing)) {
                $pdo->rollBack();
                $field = (strtolower((string)$existing['email']) === $email) ? 'Email address' : 'Username';
                Http::json(409, ['ok' => false, 'error' => $field . ' is already registered.']);
            }

            $userCount = (int)$pdo->query('SELECT COUNT(*) FROM users FOR UPDATE')->fetchColumn();
            $role = ($userCount === 0) ? 'owner' : 'user';
            $plan = ($role === 'owner') ? 'pro' : 'free';
            $maxLibs = ($role === 'owner') ? 500 : 25;

            $emailVerifiedSql = ($markUnverified && $role !== 'owner') ? 'NULL' : 'UTC_TIMESTAMP()';
            $ins = $pdo->prepare(
                "INSERT INTO users (email, username, password_hash, role, plan, status, max_libraries, display_settings_json, email_verified_at, last_login_at)
                 VALUES (:email, :username, :hash, :role, :plan, 'active', :max_libs, :disp, {$emailVerifiedSql}, UTC_TIMESTAMP())"
            );
            $ins->execute([
                ':email' => $email,
                ':username' => $username,
                ':hash' => $hash,
                ':role' => $role,
                ':plan' => $plan,
                ':max_libs' => $maxLibs,
                ':disp' => $defaultDisplay,
            ]);
            $newId = (int)$pdo->lastInsertId();
            $pdo->commit();

            $sel = $pdo->prepare('SELECT * FROM users WHERE id = :id LIMIT 1');
            $sel->execute([':id' => $newId]);
            $row = $sel->fetch();
            if (!is_array($row)) {
                throw new \RuntimeException('Failed to load newly created user.');
            }
            return $row;
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }
    }

    /**
     * Verifies username/email + password with rate limiting and status checks.
     *
     * @return array<string, mixed> Raw DB row
     */
    public static function verifyCredentials(PDO $pdo, string $login, string $password): array
    {
        self::checkRateLimit($pdo);

        $login = trim($login);
        if ($login === '' || $password === '') {
            Http::json(400, ['ok' => false, 'error' => 'Username/email and password are required.']);
        }

        $stmt = $pdo->prepare(
            'SELECT * FROM users WHERE LOWER(email) = LOWER(:l1) OR LOWER(username) = LOWER(:l2) LIMIT 1'
        );
        $stmt->execute([':l1' => $login, ':l2' => $login]);
        $row = $stmt->fetch();

        if (!is_array($row) || !password_verify($password, (string)$row['password_hash'])) {
            self::recordFailedAttempt($pdo);
            Http::json(401, ['ok' => false, 'error' => 'Invalid username/email or password.']);
        }

        if ($row['status'] !== 'active') {
            Http::json(403, ['ok' => false, 'error' => 'This account has been suspended. Please contact the administrator.']);
        }

        if (($row['role'] ?? 'user') !== 'owner' && empty($row['email_verified_at']) && self::shouldRequireEmailConfirmation($pdo)) {
            Http::json(403, ['ok' => false, 'error' => 'Please confirm your email address using the link we sent before signing in.']);
        }

        self::clearFailedAttempts($pdo);
        $upd = $pdo->prepare('UPDATE users SET last_login_at = UTC_TIMESTAMP() WHERE id = :id');
        $upd->execute([':id' => (int)$row['id']]);
        $row['last_login_at'] = gmdate('Y-m-d H:i:s');

        return $row;
    }

    public static function establishWebSession(int $userId): string
    {
        self::startSession();
        @session_regenerate_id(true);
        $_SESSION['user_id'] = $userId;
        $_SESSION['csrf_token'] = bin2hex(random_bytes(32));
        self::$cachedContext = null;
        return $_SESSION['csrf_token'];
    }

    public static function destroySession(): void
    {
        self::startSession();
        $_SESSION = [];
        if (ini_get('session.use_cookies')) {
            $params = session_get_cookie_params();
            setcookie(
                session_name(),
                '',
                time() - 42000,
                $params['path'] ?? '/',
                $params['domain'] ?? '',
                (bool)($params['secure'] ?? false),
                (bool)($params['httponly'] ?? true)
            );
        }
        @session_destroy();
        self::$cachedContext = null;
    }

    /**
     * Issues a new revocable Bearer token for the native Android app (shown once).
     *
     * @return array{token: string, tokenId: int, deviceName: string}
     */
    public static function issueApiToken(PDO $pdo, int $userId, string $deviceName = 'Android Caller'): array
    {
        $cleanDevice = trim($deviceName);
        if ($cleanDevice === '') {
            $cleanDevice = 'Android Caller';
        }
        $cleanDevice = mb_substr($cleanDevice, 0, 120);

        $revokeStmt = $pdo->prepare(
            'UPDATE user_api_tokens
             SET revoked_at = UTC_TIMESTAMP()
             WHERE user_id = :uid AND device_name = :dev AND revoked_at IS NULL'
        );
        $revokeStmt->execute([
            ':uid' => $userId,
            ':dev' => $cleanDevice,
        ]);

        $rawToken = 'bs_' . bin2hex(random_bytes(32));
        $hash = self::hashToken($rawToken);

        $stmt = $pdo->prepare(
            'INSERT INTO user_api_tokens (user_id, token_hash, device_name, last_used_at, expires_at)
             VALUES (:uid, :hash, :dev, UTC_TIMESTAMP(), UTC_TIMESTAMP() + INTERVAL 180 DAY)'
        );
        $stmt->execute([
            ':uid' => $userId,
            ':hash' => $hash,
            ':dev' => $cleanDevice,
        ]);

        return [
            'token' => $rawToken,
            'tokenId' => (int)$pdo->lastInsertId(),
            'deviceName' => $cleanDevice,
        ];
    }
}
