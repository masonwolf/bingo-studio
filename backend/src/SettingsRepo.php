<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;

/**
 * Persistent site-wide settings & branding repository backed by `site_settings`.
 * Secret credentials (SMTP password, Stripe secret/webhook keys) are AES-256-GCM
 * encrypted via Crypto and are never returned to clients.
 */
final class SettingsRepo
{
    public const DEFAULT_COLORS = [
        'primary' => '#3b82f6',
        'bg' => '#0b1020',
        'card' => '#121a2f',
        'elev' => '#192440',
        'text' => '#f1f5f9',
        'muted' => '#94a3b8',
    ];

    public const THEME_PRESETS = [
        'midnight' => [
            'label' => 'Midnight Blue',
            'colors' => [
                'primary' => '#3b82f6',
                'bg' => '#0b1020',
                'card' => '#121a2f',
                'elev' => '#192440',
                'text' => '#f1f5f9',
                'muted' => '#94a3b8',
            ],
        ],
        'emerald' => [
            'label' => 'Emerald Hall',
            'colors' => [
                'primary' => '#10b981',
                'bg' => '#071612',
                'card' => '#0d231d',
                'elev' => '#14332b',
                'text' => '#ecfdf5',
                'muted' => '#86b8a8',
            ],
        ],
        'violet' => [
            'label' => 'Royal Violet',
            'colors' => [
                'primary' => '#8b5cf6',
                'bg' => '#0f0a1d',
                'card' => '#19112f',
                'elev' => '#251a44',
                'text' => '#f5f3ff',
                'muted' => '#a99dc9',
            ],
        ],
        'sunset' => [
            'label' => 'Sunset Gold',
            'colors' => [
                'primary' => '#f59e0b',
                'bg' => '#161108',
                'card' => '#231b0e',
                'elev' => '#322714',
                'text' => '#fffbeb',
                'muted' => '#c7b287',
            ],
        ],
        'bordeaux' => [
            'label' => 'Red Wine',
            'colors' => [
                'primary' => '#be123c',
                'bg' => '#14090e',
                'card' => '#1f0f17',
                'elev' => '#2d1622',
                'text' => '#fff1f2',
                'muted' => '#caa5b0',
            ],
        ],
    ];

    private const SECRET_KEYS = [
        'emailPassword',
        'stripeSecretKey',
        'stripeWebhookSecret',
    ];

    private const MAX_LOGO_BYTES = 2 * 1024 * 1024; // 2 MB
    private const ALLOWED_LOGO_MIME = [
        'image/png' => 'png',
        'image/jpeg' => 'jpg',
        'image/webp' => 'webp',
    ];

    private const MAX_FAVICON_BYTES = 512 * 1024; // 512 KB
    private const ALLOWED_FAVICON_MIME = [
        'image/x-icon' => 'ico',
        'image/vnd.microsoft.icon' => 'ico',
        'image/png' => 'png',
        'image/webp' => 'webp',
        'image/svg+xml' => 'svg',
    ];

    /**
     * @return array<string, mixed>
     */
    private static function defaults(): array
    {
        return [
            // Branding
            'siteName' => 'Ultimate Bingo Party',
            'tagline' => 'Custom Bingo Studio',
            'primaryDomain' => 'ultimatebingo.party',
            'logoUrl' => '',
            'faviconUrl' => '',
            'themePreset' => 'midnight',
            'colors' => self::DEFAULT_COLORS,

            // Email Gateway
            'emailProvider' => 'smtp',
            'emailHost' => '',
            'emailPort' => 587,
            'emailEncryption' => 'tls',
            'emailFromName' => 'Ultimate Bingo Party',
            'emailFromAddress' => '',
            'emailUsername' => '',

            // Owner Stripe Gateway
            'stripeMode' => 'test',
            'stripePublishableKey' => '',
            'minCardPriceCents' => 100,
            'priceIncrementCents' => 25,

            // Platform Defaults & Companion Apps
            'allowPublicSignups' => true,
            'requireEmailConfirmation' => false,
            'googlePlayUrl' => '',
            'appleAppStoreUrl' => '',
            'androidPackageName' => 'party.ultimatebingo.caller',
        ];
    }

    /**
     * @return array<string, array{value: ?string, is_secret: bool}>
     */
    private static function loadRaw(PDO $pdo): array
    {
        $rows = $pdo->query('SELECT setting_key, setting_value, is_secret FROM site_settings')->fetchAll();
        $map = [];
        foreach ($rows as $r) {
            $k = (string)$r['setting_key'];
            $map[$k] = [
                'value' => $r['setting_value'] !== null ? (string)$r['setting_value'] : null,
                'is_secret' => !empty($r['is_secret']),
            ];
        }
        return $map;
    }

    private static function upsert(PDO $pdo, string $key, ?string $value, bool $isSecret = false): void
    {
        $stmt = $pdo->prepare(
            'INSERT INTO site_settings (setting_key, setting_value, is_secret)
             VALUES (:k, :v, :s)
             ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), is_secret = VALUES(is_secret)'
        );
        $stmt->execute([
            ':k' => $key,
            ':v' => $value,
            ':s' => $isSecret ? 1 : 0,
        ]);
    }

    private static function sanitizeHex(mixed $val, string $fallback): string
    {
        $s = is_string($val) ? trim($val) : '';
        return preg_match('/^#[0-9a-fA-F]{6}$/', $s) ? strtolower($s) : $fallback;
    }

    private static function sanitizeUrl(mixed $val, int $maxLen = 300): string
    {
        $s = trim((string)($val ?? ''));
        if ($s === '') {
            return '';
        }
        if (strlen($s) > $maxLen) {
            $s = substr($s, 0, $maxLen);
        }
        if (!preg_match('/^https?:\/\//i', $s)) {
            return '';
        }
        return $s;
    }

    private static function sanitizeBool(mixed $raw, bool $fallback): bool
    {
        if ($raw === null) {
            return $fallback;
        }
        if (is_bool($raw)) {
            return $raw;
        }
        if (is_numeric($raw)) {
            return ((int)$raw) !== 0;
        }
        $s = strtolower(trim((string)$raw));
        if (in_array($s, ['1', 'true', 'yes', 'on'], true)) {
            return true;
        }
        if (in_array($s, ['0', 'false', 'no', 'off'], true)) {
            return false;
        }
        return $fallback;
    }

    /**
     * @param array<string, array{value: ?string, is_secret: bool}> $raw
     * @return array<string, mixed>
     */
    private static function hydrate(array $raw): array
    {
        $d = self::defaults();
        $str = static fn (string $k, string $fb): string => array_key_exists($k, $raw) && $raw[$k]['value'] !== null ? $raw[$k]['value'] : $fb;
        $int = static fn (string $k, int $fb): int => array_key_exists($k, $raw) && $raw[$k]['value'] !== null && is_numeric($raw[$k]['value']) ? (int)$raw[$k]['value'] : $fb;
        $bool = static fn (string $k, bool $fb): bool => array_key_exists($k, $raw) ? self::sanitizeBool($raw[$k]['value'], $fb) : $fb;

        $colors = self::DEFAULT_COLORS;
        if (isset($raw['colors']['value']) && is_string($raw['colors']['value'])) {
            $decoded = json_decode($raw['colors']['value'], true);
            if (is_array($decoded)) {
                foreach (self::DEFAULT_COLORS as $ck => $cv) {
                    $colors[$ck] = self::sanitizeHex($decoded[$ck] ?? null, $cv);
                }
            }
        }

        $themePreset = $str('themePreset', $d['themePreset']);
        if (!isset(self::THEME_PRESETS[$themePreset]) && $themePreset !== 'custom') {
            $themePreset = 'midnight';
        }

        return [
            'siteName' => $str('siteName', $d['siteName']),
            'tagline' => $str('tagline', $d['tagline']),
            'primaryDomain' => $str('primaryDomain', $d['primaryDomain']),
            'logoUrl' => $str('logoUrl', $d['logoUrl']),
            'faviconUrl' => $str('faviconUrl', $d['faviconUrl']),
            'themePreset' => $themePreset,
            'colors' => $colors,

            'emailProvider' => $str('emailProvider', $d['emailProvider']),
            'emailHost' => $str('emailHost', $d['emailHost']),
            'emailPort' => $int('emailPort', $d['emailPort']),
            'emailEncryption' => $str('emailEncryption', $d['emailEncryption']),
            'emailFromName' => $str('emailFromName', $d['emailFromName']),
            'emailFromAddress' => $str('emailFromAddress', $d['emailFromAddress']),
            'emailUsername' => $str('emailUsername', $d['emailUsername']),

            'stripeMode' => $str('stripeMode', $d['stripeMode']),
            'stripePublishableKey' => $str('stripePublishableKey', $d['stripePublishableKey']),
            'minCardPriceCents' => $int('minCardPriceCents', $d['minCardPriceCents']),
            'priceIncrementCents' => $int('priceIncrementCents', $d['priceIncrementCents']),

            'allowPublicSignups' => $bool('allowPublicSignups', $d['allowPublicSignups']),
            'requireEmailConfirmation' => $bool('requireEmailConfirmation', $d['requireEmailConfirmation']),
            'googlePlayUrl' => $str('googlePlayUrl', $d['googlePlayUrl']),
            'appleAppStoreUrl' => $str('appleAppStoreUrl', $d['appleAppStoreUrl']),
            'androidPackageName' => $str('androidPackageName', $d['androidPackageName']),
        ];
    }

    /**
     * Public endpoint payload — NO secrets.
     *
     * @return array<string, mixed>
     */
    public static function getPublicBranding(PDO $pdo): array
    {
        $h = self::hydrate(self::loadRaw($pdo));
        return [
            'siteName' => $h['siteName'],
            'tagline' => $h['tagline'],
            'primaryDomain' => $h['primaryDomain'],
            'logoUrl' => $h['logoUrl'],
            'faviconUrl' => $h['faviconUrl'],
            'themePreset' => $h['themePreset'],
            'colors' => $h['colors'],
            'googlePlayUrl' => $h['googlePlayUrl'],
            'appleAppStoreUrl' => $h['appleAppStoreUrl'],
            'androidPackageName' => $h['androidPackageName'],
            'allowPublicSignups' => $h['allowPublicSignups'],
            'requireEmailConfirmation' => $h['requireEmailConfirmation'],
            'defaultMaxCards' => Constants::DEFAULT_MAX_CARDS_PER_PLAYER,
            'playerNameMaxLength' => Constants::PLAYER_NAME_MAX_LENGTH,
            'sessionExpiryHours' => Constants::SESSION_EXPIRY_HOURS,
            'minCardPriceCents' => $h['minCardPriceCents'],
            'priceIncrementCents' => $h['priceIncrementCents'],
            'proTiersEnabled' => Auth::proTiersEnabled(),
        ];
    }

    /**
     * Internal server-only helper returning decrypted email gateway config.
     * NEVER return this array directly in any HTTP response!
     *
     * @return array<string, mixed>
     */
    public static function getDecryptedEmailConfig(PDO $pdo): array
    {
        $raw = self::loadRaw($pdo);
        $h = self::hydrate($raw);
        $encPass = $raw['emailPassword']['value'] ?? '';
        $plainPass = ($encPass !== '' && $encPass !== null) ? (Crypto::decrypt($encPass) ?? '') : '';
        return [
            'emailProvider' => $h['emailProvider'],
            'emailHost' => $h['emailHost'],
            'emailPort' => $h['emailPort'],
            'emailEncryption' => $h['emailEncryption'],
            'emailFromName' => $h['emailFromName'],
            'emailFromAddress' => $h['emailFromAddress'],
            'emailUsername' => $h['emailUsername'],
            'emailPassword' => $plainPass,
            'primaryDomain' => $h['primaryDomain'],
            'siteName' => $h['siteName'],
        ];
    }

    /**
     * Internal server-only helper returning decrypted Stripe gateway config.
     * NEVER return this array directly in any HTTP response!
     *
     * @return array<string, mixed>
     */
    public static function getDecryptedStripeConfig(PDO $pdo): array
    {
        $raw = self::loadRaw($pdo);
        $h = self::hydrate($raw);
        $encSk = $raw['stripeSecretKey']['value'] ?? '';
        $encWh = $raw['stripeWebhookSecret']['value'] ?? '';
        return [
            'stripeMode' => $h['stripeMode'],
            'stripePublishableKey' => $h['stripePublishableKey'],
            'stripeSecretKey' => ($encSk !== '' && $encSk !== null) ? (Crypto::decrypt($encSk) ?? '') : '',
            'stripeWebhookSecret' => ($encWh !== '' && $encWh !== null) ? (Crypto::decrypt($encWh) ?? '') : '',
            'minCardPriceCents' => $h['minCardPriceCents'],
            'priceIncrementCents' => $h['priceIncrementCents'],
            'primaryDomain' => $h['primaryDomain'],
            'siteName' => $h['siteName'],
        ];
    }

    /**
     * Admin endpoint payload — all non-secret settings + boolean secret flags.
     * Never returns plaintext secret values.
     *
     * @return array<string, mixed>
     */
    public static function getAdminSettings(PDO $pdo): array
    {
        $raw = self::loadRaw($pdo);
        $h = self::hydrate($raw);
        $h['defaultMaxCards'] = Constants::DEFAULT_MAX_CARDS_PER_PLAYER;
        $h['playerNameMaxLength'] = Constants::PLAYER_NAME_MAX_LENGTH;
        $h['sessionExpiryHours'] = Constants::SESSION_EXPIRY_HOURS;
        $h['encryptionKeyConfigured'] = Crypto::hasEncryptionKey();
        $h['emailPasswordConfigured'] = !empty($raw['emailPassword']['value']);
        $h['stripeSecretKeyConfigured'] = !empty($raw['stripeSecretKey']['value']);
        $h['stripeWebhookSecretConfigured'] = !empty($raw['stripeWebhookSecret']['value']);
        $h['emailConfigured'] = Mailer::isConfigured($pdo);
        $h['stripeConfigured'] = StripeClient::isConfigured($pdo);
        $h['proTiersEnabled'] = Auth::proTiersEnabled();
        return $h;
    }

    /**
     * Validates and persists site settings. Secrets are encrypted with AES-256-GCM.
     *
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function saveAdminSettings(PDO $pdo, array $body): array
    {
        // Check if any secret is being set before doing any DB writes
        foreach (self::SECRET_KEYS as $sk) {
            if (isset($body[$sk]) && is_string($body[$sk]) && trim($body[$sk]) !== '') {
                if (!Crypto::hasEncryptionKey()) {
                    Http::json(400, [
                        'ok' => false,
                        'error' => 'Set app_encryption_key in config.php before saving secret credentials.',
                    ]);
                }
            }
        }

        $pdo->beginTransaction();
        try {
            if (array_key_exists('siteName', $body)) {
                $v = mb_substr(trim((string)$body['siteName']), 0, 80);
                if ($v === '') {
                    $v = 'Ultimate Bingo Party';
                }
                self::upsert($pdo, 'siteName', $v, false);
            }
            if (array_key_exists('tagline', $body)) {
                self::upsert($pdo, 'tagline', mb_substr(trim((string)$body['tagline']), 0, 120), false);
            }
            if (array_key_exists('primaryDomain', $body)) {
                $dom = trim((string)$body['primaryDomain']);
                $dom = preg_replace('/^https?:\/\//i', '', $dom) ?? $dom;
                $dom = rtrim($dom, '/');
                self::upsert($pdo, 'primaryDomain', mb_substr($dom, 0, 160), false);
            }
            if (array_key_exists('logoUrl', $body)) {
                $lu = trim((string)$body['logoUrl']);
                if ($lu === '' || preg_match('/^(assets\/branding\/[A-Za-z0-9._-]+\??[A-Za-z0-9=&_-]*|https?:\/\/)/i', $lu)) {
                    self::upsert($pdo, 'logoUrl', mb_substr($lu, 0, 300), false);
                }
            }
            if (!empty($body['clearFavicon'])) {
                self::upsert($pdo, 'faviconUrl', '', false);
            } elseif (array_key_exists('faviconUrl', $body)) {
                $fu = trim((string)$body['faviconUrl']);
                if ($fu === '' || preg_match('/^(assets\/branding\/[A-Za-z0-9._-]+\??[A-Za-z0-9=&_-]*|https?:\/\/)/i', $fu)) {
                    self::upsert($pdo, 'faviconUrl', mb_substr($fu, 0, 300), false);
                }
            }
            if (array_key_exists('themePreset', $body)) {
                $tp = strtolower(trim((string)$body['themePreset']));
                if (!isset(self::THEME_PRESETS[$tp]) && $tp !== 'custom') {
                    $tp = 'midnight';
                }
                self::upsert($pdo, 'themePreset', $tp, false);
            }
            if (isset($body['colors']) && is_array($body['colors'])) {
                $cleanColors = [];
                foreach (self::DEFAULT_COLORS as $ck => $cv) {
                    $cleanColors[$ck] = self::sanitizeHex($body['colors'][$ck] ?? null, $cv);
                }
                self::upsert($pdo, 'colors', json_encode($cleanColors, JSON_UNESCAPED_SLASHES), false);
            }

            // Email Gateway
            if (array_key_exists('emailProvider', $body)) {
                $ep = strtolower(trim((string)$body['emailProvider']));
                if (!in_array($ep, ['smtp', 'sendgrid', 'mailgun', 'postmark'], true)) {
                    $ep = 'smtp';
                }
                self::upsert($pdo, 'emailProvider', $ep, false);
            }
            if (array_key_exists('emailHost', $body)) {
                self::upsert($pdo, 'emailHost', mb_substr(trim((string)$body['emailHost']), 0, 180), false);
            }
            if (array_key_exists('emailPort', $body)) {
                $port = max(1, min(65535, (int)$body['emailPort']));
                self::upsert($pdo, 'emailPort', (string)$port, false);
            }
            if (array_key_exists('emailEncryption', $body)) {
                $enc = strtolower(trim((string)$body['emailEncryption']));
                if (!in_array($enc, ['tls', 'ssl', 'none'], true)) {
                    $enc = 'tls';
                }
                self::upsert($pdo, 'emailEncryption', $enc, false);
            }
            if (array_key_exists('emailFromName', $body)) {
                self::upsert($pdo, 'emailFromName', mb_substr(trim((string)$body['emailFromName']), 0, 100), false);
            }
            if (array_key_exists('emailFromAddress', $body)) {
                $fa = trim((string)$body['emailFromAddress']);
                if ($fa !== '' && !filter_var($fa, FILTER_VALIDATE_EMAIL)) {
                    $pdo->rollBack();
                    Http::json(400, ['ok' => false, 'error' => 'Invalid From Email address.']);
                }
                self::upsert($pdo, 'emailFromAddress', mb_substr($fa, 0, 200), false);
            }
            if (array_key_exists('emailUsername', $body)) {
                self::upsert($pdo, 'emailUsername', mb_substr(trim((string)$body['emailUsername']), 0, 180), false);
            }

            // Owner Stripe Gateway
            if (array_key_exists('stripeMode', $body)) {
                $sm = strtolower(trim((string)$body['stripeMode']));
                if (!in_array($sm, ['test', 'live'], true)) {
                    $sm = 'test';
                }
                self::upsert($pdo, 'stripeMode', $sm, false);
            }
            if (array_key_exists('stripePublishableKey', $body)) {
                self::upsert($pdo, 'stripePublishableKey', mb_substr(trim((string)$body['stripePublishableKey']), 0, 220), false);
            }
            if (array_key_exists('minCardPriceCents', $body)) {
                $mc = max(50, min(50000, (int)$body['minCardPriceCents']));
                self::upsert($pdo, 'minCardPriceCents', (string)$mc, false);
            }
            if (array_key_exists('priceIncrementCents', $body)) {
                $pi = max(1, min(1000, (int)$body['priceIncrementCents']));
                self::upsert($pdo, 'priceIncrementCents', (string)$pi, false);
            }

            // Platform Defaults & Companion App Links
            if (array_key_exists('allowPublicSignups', $body)) {
                self::upsert($pdo, 'allowPublicSignups', self::sanitizeBool($body['allowPublicSignups'], true) ? '1' : '0', false);
            }
            if (array_key_exists('requireEmailConfirmation', $body)) {
                self::upsert($pdo, 'requireEmailConfirmation', self::sanitizeBool($body['requireEmailConfirmation'], false) ? '1' : '0', false);
            }
            if (array_key_exists('googlePlayUrl', $body)) {
                self::upsert($pdo, 'googlePlayUrl', self::sanitizeUrl($body['googlePlayUrl']), false);
            }
            if (array_key_exists('appleAppStoreUrl', $body)) {
                self::upsert($pdo, 'appleAppStoreUrl', self::sanitizeUrl($body['appleAppStoreUrl']), false);
            }
            if (array_key_exists('androidPackageName', $body)) {
                $pkg = trim((string)$body['androidPackageName']);
                if ($pkg === '' || !preg_match('/^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/', $pkg)) {
                    $pkg = 'party.ultimatebingo.caller';
                }
                self::upsert($pdo, 'androidPackageName', mb_substr($pkg, 0, 120), false);
            }

            // Encrypted secrets (only overwrite when non-empty string provided, or explicitly cleared via clear<Key>)
            foreach (self::SECRET_KEYS as $sk) {
                $clearFlag = 'clear' . ucfirst($sk);
                if (!empty($body[$clearFlag])) {
                    self::upsert($pdo, $sk, '', true);
                    continue;
                }
                if (isset($body[$sk]) && is_string($body[$sk])) {
                    $trimmed = trim($body[$sk]);
                    if ($trimmed !== '') {
                        self::upsert($pdo, $sk, Crypto::encrypt($trimmed), true);
                    }
                }
            }

            $pdo->commit();
        } catch (\Throwable $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        return self::getAdminSettings($pdo);
    }

    /**
     * Uploads and validates a branding logo (PNG/JPG/WEBP <= 2 MB).
     *
     * @param array<string, mixed> $file
     * @return array{ok: true, logoUrl: string}
     */
    public static function uploadBrandingLogo(PDO $pdo, array $file): array
    {
        if (empty($file) || !isset($file['tmp_name']) || (int)($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            Http::json(400, ['ok' => false, 'error' => 'Please select a valid image file to upload.']);
        }
        $size = (int)($file['size'] ?? 0);
        if ($size <= 0 || $size > self::MAX_LOGO_BYTES) {
            Http::json(400, ['ok' => false, 'error' => 'Logo image must be 2 MB or smaller.']);
        }
        $tmp = (string)$file['tmp_name'];
        $finfo = new \finfo(FILEINFO_MIME_TYPE);
        $mime = (string)$finfo->file($tmp);
        if (!isset(self::ALLOWED_LOGO_MIME[$mime])) {
            Http::json(400, ['ok' => false, 'error' => 'Only PNG, JPG, and WEBP logo images are supported.']);
        }
        $ext = self::ALLOWED_LOGO_MIME[$mime];

        $dir = CuratedMedia::webRoot() . DIRECTORY_SEPARATOR . 'assets' . DIRECTORY_SEPARATOR . 'branding';
        if (!is_dir($dir) && !@mkdir($dir, 0755, true) && !is_dir($dir)) {
            Http::json(500, ['ok' => false, 'error' => 'Could not create assets/branding directory.']);
        }
        $hta = $dir . DIRECTORY_SEPARATOR . '.htaccess';
        if (!is_file($hta)) {
            $rules = implode("\n", [
                'Options -Indexes -ExecCGI',
                '<IfModule mod_php.c>',
                '  php_flag engine off',
                '</IfModule>',
                '<FilesMatch "\.(?i:php|phtml|phar|cgi|pl|py|sh|exe|html|htm|svg)$">',
                '  Require all denied',
                '</FilesMatch>',
                '',
            ]);
            @file_put_contents($hta, $rules);
        }

        // Remove older site-logo.* variants so only one logo file exists
        foreach (['png', 'jpg', 'webp'] as $oldExt) {
            $oldPath = $dir . DIRECTORY_SEPARATOR . 'site-logo.' . $oldExt;
            if (is_file($oldPath)) {
                @unlink($oldPath);
            }
        }

        $target = $dir . DIRECTORY_SEPARATOR . 'site-logo.' . $ext;
        if (!@move_uploaded_file($tmp, $target)) {
            if (!@copy($tmp, $target)) {
                Http::json(500, ['ok' => false, 'error' => 'Failed to store uploaded logo image.']);
            }
        }
        @chmod($target, 0644);

        $logoUrl = 'assets/branding/site-logo.' . $ext . '?t=' . time();
        self::upsert($pdo, 'logoUrl', $logoUrl, false);

        return ['ok' => true, 'logoUrl' => $logoUrl];
    }

    /**
     * Uploads and validates a site favicon (ICO/PNG/WEBP/SVG <= 512 KB).
     *
     * @param array<string, mixed> $file
     * @return array{ok: true, faviconUrl: string}
     */
    public static function uploadBrandingFavicon(PDO $pdo, array $file): array
    {
        if (empty($file) || !isset($file['tmp_name']) || (int)($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            Http::json(400, ['ok' => false, 'error' => 'Please select a valid favicon file to upload.']);
        }
        $size = (int)($file['size'] ?? 0);
        if ($size <= 0 || $size > self::MAX_FAVICON_BYTES) {
            Http::json(400, ['ok' => false, 'error' => 'Favicon file must be 512 KB or smaller.']);
        }
        $tmp = (string)$file['tmp_name'];
        $finfo = new \finfo(FILEINFO_MIME_TYPE);
        $mime = (string)$finfo->file($tmp);
        $origExt = strtolower((string)pathinfo((string)($file['name'] ?? ''), PATHINFO_EXTENSION));
        $ext = self::ALLOWED_FAVICON_MIME[$mime] ?? '';
        if ($ext === '' && $origExt === 'ico' && $mime === 'application/octet-stream') {
            $ext = 'ico';
        }
        if ($ext === '' && $origExt === 'svg' && ($mime === 'text/plain' || $mime === 'text/xml')) {
            $ext = 'svg';
        }
        if ($ext === '') {
            Http::json(400, ['ok' => false, 'error' => 'Only ICO, PNG, WEBP, and SVG favicons are supported.']);
        }

        $dir = CuratedMedia::webRoot() . DIRECTORY_SEPARATOR . 'assets' . DIRECTORY_SEPARATOR . 'branding';
        if (!is_dir($dir) && !@mkdir($dir, 0755, true) && !is_dir($dir)) {
            Http::json(500, ['ok' => false, 'error' => 'Could not create assets/branding directory.']);
        }

        // Remove older favicon.* variants so only one favicon file exists
        foreach (['ico', 'png', 'webp', 'svg'] as $oldExt) {
            $oldPath = $dir . DIRECTORY_SEPARATOR . 'favicon.' . $oldExt;
            if (is_file($oldPath)) {
                @unlink($oldPath);
            }
        }

        $target = $dir . DIRECTORY_SEPARATOR . 'favicon.' . $ext;
        if (!@move_uploaded_file($tmp, $target)) {
            if (!@copy($tmp, $target)) {
                Http::json(500, ['ok' => false, 'error' => 'Failed to store uploaded favicon file.']);
            }
        }
        @chmod($target, 0644);

        $faviconUrl = 'assets/branding/favicon.' . $ext . '?t=' . time();
        self::upsert($pdo, 'faviconUrl', $faviconUrl, false);

        return ['ok' => true, 'faviconUrl' => $faviconUrl];
    }
}
