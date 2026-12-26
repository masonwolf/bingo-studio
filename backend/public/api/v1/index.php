<?php
declare(strict_types=1);

/**
 * Bingo Studio — Versioned REST API Router (/api/v1/)
 * Milestone 1: Multi-User Auth (Web Session + Android Bearer Tokens),
 * Global Display Settings, and Owner Admin Endpoints.
 */

require_once __DIR__ . '/bootstrap.php';

use BingoStudio\AdminRepo;
use BingoStudio\Auth;
use BingoStudio\CatalogRepo;
use BingoStudio\Config;
use BingoStudio\Crypto;
use BingoStudio\CuratedMedia;
use BingoStudio\Database;
use BingoStudio\Http;
use BingoStudio\LibraryRepo;
use BingoStudio\Mailer;
use BingoStudio\SessionRepo;
use BingoStudio\SettingsRepo;
use BingoStudio\StripeClient;
use BingoStudio\Totp;

Http::sendSecurityHeaders();

$method = Http::method();
$route = Http::routePath();

try {
    $pdo = Database::connection();
    Database::ensureAllSchemas($pdo);

    // Load Pro plugin classes early (without executing routes) so CatalogRepo & webhooks can use them
    $proPlugin = Auth::proPluginBootstrapPath();
    if ($proPlugin !== null) {
        $proLib = dirname($proPlugin) . '/lib.php';
        if (is_file($proLib)) {
            require_once $proLib;
        }
    }

    // ==================== HEALTH ====================
    if ($route === '/health' && $method === 'GET') {
        $row = $pdo->query('SELECT 1 AS alive')->fetch();
        $allReady = Database::ensureAllSchemas($pdo);
        Http::json(200, [
            'ok' => true,
            'service' => 'bingo-studio-api',
            'apiVersion' => 'v1',
            'phpVersion' => PHP_VERSION,
            'database' => ($row && (int)$row['alive'] === 1) ? 'connected' : 'error',
            'planSchemaReady' => $allReady,
            'milestone8SchemaReady' => $allReady,
            'adminSettingsSchemaReady' => $allReady,
        ]);
    }

    // ==================== PUBLIC SITE BRANDING ====================
    if ($route === '/branding' && $method === 'GET') {
        Http::json(200, array_merge(['ok' => true], SettingsRepo::getPublicBranding($pdo)));
    }

    // ==================== AUTH ====================
    if ($route === '/auth/me' && $method === 'GET') {
        $ctx = Auth::context($pdo);
        $csrf = ($ctx['authMode'] === 'session' || !$ctx['authenticated']) ? Auth::ensureCsrfToken() : null;
        Http::json(200, [
            'ok' => true,
            'authenticated' => $ctx['authenticated'],
            'authMode' => $ctx['authMode'],
            'needsOwnerSetup' => Auth::needsOwnerSetup($pdo),
            'user' => $ctx['user'],
            'csrfToken' => $csrf,
            'defaultCastAppId' => (trim((string)Config::get('cast_app_id', '')) ?: '1FFED2B5'),
            'studioAdConfig' => [
                'adsenseClient' => trim((string)Config::get('studio_adsense_client', '')),
                'adsenseSlot' => trim((string)Config::get('studio_adsense_slot', '')),
            ],
        ]);
    }

    if ($route === '/auth/register' && $method === 'POST') {
        $body = Http::readJsonBody();
        $requireVerify = Auth::shouldRequireEmailConfirmation($pdo);
        $row = Auth::registerUser(
            $pdo,
            (string)($body['email'] ?? ''),
            (string)($body['username'] ?? ''),
            (string)($body['password'] ?? ''),
            $requireVerify
        );
        $user = Auth::publicUser($row);

        if ($requireVerify && ($row['role'] ?? 'user') !== 'owner') {
            $branding = SettingsRepo::getPublicBranding($pdo);
            $siteName = (string)($branding['siteName'] ?: 'Ultimate Bingo Party');
            $domain = preg_replace('/^https?:\/\//i', '', rtrim((string)($branding['primaryDomain'] ?: 'ultimatebingo.party'), '/')) ?? 'ultimatebingo.party';
            $rawToken = Auth::createEmailVerificationToken($pdo, (int)$row['id']);
            $verifyUrl = 'https://' . $domain . '/studio/?verifyEmailToken=' . rawurlencode($rawToken);
            $safeName = htmlspecialchars((string)$row['username'], ENT_QUOTES, 'UTF-8');
            $safeSite = htmlspecialchars($siteName, ENT_QUOTES, 'UTF-8');
            $safeUrl = htmlspecialchars($verifyUrl, ENT_QUOTES, 'UTF-8');
            try {
                Mailer::send(
                    $pdo,
                    (string)$row['email'],
                    "Confirm your email — {$siteName}",
                    "<p>Hi {$safeName},</p><p>Please confirm your email address to activate your {$safeSite} account:</p><p><a href=\"{$safeUrl}\">Confirm Email Address</a></p><p>This link expires in 24 hours.</p>",
                    "Hi {$row['username']},\n\nConfirm your {$siteName} email address:\n{$verifyUrl}\n\nThis link expires in 24 hours."
                );
            } catch (\Throwable $e) {
                error_log('[bingo-studio mail] verify send failed: ' . $e->getMessage());
            }
            Http::json(201, ['ok' => true, 'requiresEmailVerification' => true, 'email' => (string)$row['email']]);
        }

        $resp = ['ok' => true, 'user' => $user];
        if (!empty($body['issueToken'])) {
            $issued = Auth::issueApiToken($pdo, (int)$row['id'], (string)($body['deviceName'] ?? 'Android Caller'));
            $resp['token'] = $issued['token'];
            $resp['tokenId'] = $issued['tokenId'];
        } else {
            $resp['csrfToken'] = Auth::establishWebSession((int)$row['id']);
        }
        Http::json(201, $resp);
    }

    if ($route === '/auth/verify-email' && $method === 'POST') {
        $body = Http::readJsonBody();
        Auth::verifyEmailWithToken($pdo, (string)($body['token'] ?? ''));
        Http::json(200, ['ok' => true]);
    }

    if ($route === '/auth/reset-password' && $method === 'POST') {
        $body = Http::readJsonBody();
        Auth::resetPasswordWithToken($pdo, (string)($body['token'] ?? ''), (string)($body['newPassword'] ?? ''));
        Http::json(200, ['ok' => true]);
    }

    if ($route === '/auth/login' && $method === 'POST') {
        $body = Http::readJsonBody();
        $login = (string)($body['login'] ?? ($body['username'] ?? ($body['email'] ?? '')));
        $row = Auth::verifyCredentials($pdo, $login, (string)($body['password'] ?? ''));
        if (Auth::isAdmin($row) && !empty($row['totp_enabled'])) {
            $challengeToken = Auth::createTwoFactorChallenge($pdo, (int)$row['id'], 'web', null);
            Http::json(200, [
                'ok' => true,
                'requires2fa' => true,
                'challengeToken' => $challengeToken,
            ]);
        }
        $csrf = Auth::establishWebSession((int)$row['id']);
        $pubUser = Auth::publicUser($row);
        Http::json(200, [
            'ok' => true,
            'user' => $pubUser,
            'requires2faSetup' => !empty($pubUser['requires2faSetup']),
            'csrfToken' => $csrf,
        ]);
    }

    if ($route === '/auth/logout' && $method === 'POST') {
        Auth::destroySession();
        Http::json(200, ['ok' => true]);
    }

    if ($route === '/auth/token-login' && $method === 'POST') {
        $body = Http::readJsonBody();
        $login = (string)($body['login'] ?? ($body['username'] ?? ($body['email'] ?? '')));
        $deviceName = (string)($body['deviceName'] ?? 'Android Caller');
        $row = Auth::verifyCredentials($pdo, $login, (string)($body['password'] ?? ''));
        if (Auth::isAdmin($row) && !empty($row['totp_enabled'])) {
            $challengeToken = Auth::createTwoFactorChallenge($pdo, (int)$row['id'], 'api', $deviceName);
            Http::json(200, [
                'ok' => true,
                'requires2fa' => true,
                'challengeToken' => $challengeToken,
            ]);
        }
        if (Auth::isAdmin($row) && empty($row['totp_enabled'])) {
            Http::json(200, [
                'ok' => true,
                'requires2faSetup' => true,
                'error' => 'Your admin account requires 2-Factor Authentication setup. Please sign in on the web portal to scan your Authenticator QR code first.',
            ]);
        }
        $issued = Auth::issueApiToken($pdo, (int)$row['id'], $deviceName);
        Http::json(200, [
            'ok' => true,
            'token' => $issued['token'],
            'tokenId' => $issued['tokenId'],
            'deviceName' => $issued['deviceName'],
            'user' => Auth::publicUser($row),
        ]);
    }

    if ($route === '/auth/2fa/verify' && $method === 'POST') {
        $body = Http::readJsonBody();
        $challengeToken = (string)($body['challengeToken'] ?? '');
        $code = (string)($body['code'] ?? '');
        $res = Auth::verifyAndConsumeTwoFactorChallenge($pdo, $challengeToken, $code);
        $userRow = $res['user'];
        $pubUser = Auth::publicUser($userRow);
        if ($res['channel'] === 'api') {
            $issued = Auth::issueApiToken($pdo, (int)$userRow['id'], $res['deviceName'] ?? 'Android Caller');
            Http::json(200, [
                'ok' => true,
                'token' => $issued['token'],
                'tokenId' => $issued['tokenId'],
                'deviceName' => $issued['deviceName'],
                'user' => $pubUser,
                'usedRecoveryCode' => $res['usedRecoveryCode'],
            ]);
        }
        $csrf = Auth::establishWebSession((int)$userRow['id']);
        Http::json(200, [
            'ok' => true,
            'user' => $pubUser,
            'csrfToken' => $csrf,
            'usedRecoveryCode' => $res['usedRecoveryCode'],
        ]);
    }

    if ($route === '/auth/2fa/setup/start' && $method === 'POST') {
        $user = Auth::requireUser($pdo, true);
        if (!Auth::isAdmin($user)) {
            Http::json(403, ['ok' => false, 'error' => 'Two-factor authentication setup is currently for admin accounts.']);
        }
        $secret = Totp::generateSecret(20);
        $stored = Auth::encryptSecretIfPossible($secret);
        $upd = $pdo->prepare('UPDATE users SET totp_secret = :sec, totp_enabled = 0 WHERE id = :id');
        $upd->execute([':sec' => $stored, ':id' => (int)$user['id']]);
        $branding = SettingsRepo::getPublicBranding($pdo);
        $issuer = (string)($branding['siteName'] ?? 'Ultimate Bingo Party');
        if (trim($issuer) === '') {
            $issuer = 'Ultimate Bingo Party';
        }
        $account = (string)($user['email'] ?: $user['username']);
        $otpauthUri = Totp::buildOtpAuthUri($issuer, $account, $secret);
        Http::json(200, [
            'ok' => true,
            'secret' => $secret,
            'otpauthUri' => $otpauthUri,
            'issuer' => $issuer,
            'account' => $account,
        ]);
    }

    if ($route === '/auth/2fa/setup/confirm' && $method === 'POST') {
        $user = Auth::requireUser($pdo, true);
        if (!Auth::isAdmin($user)) {
            Http::json(403, ['ok' => false, 'error' => 'Two-factor authentication setup is currently for admin accounts.']);
        }
        $body = Http::readJsonBody();
        $code = (string)($body['code'] ?? '');
        $sel = $pdo->prepare('SELECT * FROM users WHERE id = :id LIMIT 1');
        $sel->execute([':id' => (int)$user['id']]);
        $row = $sel->fetch();
        if (!is_array($row)) {
            Http::json(404, ['ok' => false, 'error' => 'Account not found.']);
        }
        $secret = Auth::decryptSecretIfNeeded(isset($row['totp_secret']) ? (string)$row['totp_secret'] : null);
        if ($secret === null || $secret === '') {
            Http::json(400, ['ok' => false, 'error' => '2FA setup has not been started. Please reload and try again.']);
        }
        if (!Totp::verifyCode($secret, $code, 1)) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid 6-digit code. Check your authenticator app time and try again.']);
        }
        $recoveryCodes = Totp::generateRecoveryCodes(8);
        $hashes = array_map(static fn (string $c): string => Totp::hashRecoveryCode($c), $recoveryCodes);
        $upd = $pdo->prepare(
            'UPDATE users SET totp_enabled = 1, totp_recovery_hashes_json = :hashes WHERE id = :id'
        );
        $upd->execute([
            ':hashes' => json_encode($hashes),
            ':id' => (int)$user['id'],
        ]);
        $row['totp_enabled'] = 1;
        $row['totp_recovery_hashes_json'] = json_encode($hashes);
        Http::json(200, [
            'ok' => true,
            'recoveryCodes' => $recoveryCodes,
            'user' => Auth::publicUser($row),
        ]);
    }

    if ($route === '/auth/tokens' && $method === 'GET') {
        $user = Auth::requireUser($pdo, false);
        $ctx = Auth::context($pdo);
        $stmt = $pdo->prepare(
            'SELECT id, device_name, last_used_at, expires_at, created_at
             FROM user_api_tokens
             WHERE user_id = :uid AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP())
             ORDER BY last_used_at DESC, id DESC'
        );
        $stmt->execute([':uid' => (int)$user['id']]);
        $tokens = [];
        foreach ($stmt->fetchAll() as $r) {
            $tokens[] = [
                'id' => (int)$r['id'],
                'deviceName' => (string)$r['device_name'],
                'lastUsedAt' => $r['last_used_at'],
                'expiresAt' => $r['expires_at'],
                'createdAt' => $r['created_at'],
                'isCurrent' => ($ctx['tokenId'] !== null && (int)$r['id'] === (int)$ctx['tokenId']),
            ];
        }
        Http::json(200, ['ok' => true, 'tokens' => $tokens]);
    }

    if ($route === '/auth/token-revoke' && $method === 'POST') {
        $user = Auth::requireUser($pdo, true);
        $ctx = Auth::context($pdo);
        $body = Http::readJsonBody();
        $targetTokenId = isset($body['tokenId']) ? (int)$body['tokenId'] : (int)($ctx['tokenId'] ?? 0);
        if ($targetTokenId <= 0) {
            Http::json(400, ['ok' => false, 'error' => 'tokenId is required.']);
        }
        $upd = $pdo->prepare(
            'UPDATE user_api_tokens SET revoked_at = UTC_TIMESTAMP()
             WHERE id = :tid AND user_id = :uid AND revoked_at IS NULL'
        );
        $upd->execute([':tid' => $targetTokenId, ':uid' => (int)$user['id']]);
        Http::json(200, ['ok' => true, 'revoked' => $upd->rowCount() > 0]);
    }

    if ($route === '/auth/change-password' && $method === 'POST') {
        $user = Auth::requireUser($pdo, true);
        $body = Http::readJsonBody();
        $curPw = (string)($body['currentPassword'] ?? '');
        $newPw = (string)($body['newPassword'] ?? '');
        if (strlen($newPw) < 8 || strlen($newPw) > 128) {
            Http::json(400, ['ok' => false, 'error' => 'New password must be at least 8 characters.']);
        }
        $sel = $pdo->prepare('SELECT password_hash FROM users WHERE id = :id LIMIT 1');
        $sel->execute([':id' => (int)$user['id']]);
        $row = $sel->fetch();
        if (!is_array($row) || !password_verify($curPw, (string)$row['password_hash'])) {
            Http::json(403, ['ok' => false, 'error' => 'Current password is incorrect.']);
        }
        $upd = $pdo->prepare('UPDATE users SET password_hash = :hash WHERE id = :id');
        $upd->execute([':hash' => Auth::hashPassword($newPw), ':id' => (int)$user['id']]);

        if (!empty($body['revokeOtherTokens'])) {
            $ctx = Auth::context($pdo);
            if ($ctx['tokenId'] !== null) {
                $rev = $pdo->prepare('UPDATE user_api_tokens SET revoked_at = UTC_TIMESTAMP() WHERE user_id = :uid AND id <> :cur AND revoked_at IS NULL');
                $rev->execute([':uid' => (int)$user['id'], ':cur' => (int)$ctx['tokenId']]);
            } else {
                $rev = $pdo->prepare('UPDATE user_api_tokens SET revoked_at = UTC_TIMESTAMP() WHERE user_id = :uid AND revoked_at IS NULL');
                $rev->execute([':uid' => (int)$user['id']]);
            }
        }
        Http::json(200, ['ok' => true]);
    }

    // ==================== GLOBAL USER DISPLAY SETTINGS ====================
    if ($route === '/settings/display' && $method === 'GET') {
        $user = Auth::requireUser($pdo, false);
        Http::json(200, ['ok' => true, 'displaySettings' => $user['displaySettings']]);
    }

    if ($route === '/settings/display' && ($method === 'PUT' || $method === 'POST')) {
        $user = Auth::requireUser($pdo, true);
        $body = Http::readJsonBody();
        $normalized = Auth::normalizeDisplaySettings($body, Auth::canSellCards($user));
        $upd = $pdo->prepare('UPDATE users SET display_settings_json = :json WHERE id = :id');
        $upd->execute([
            ':json' => json_encode($normalized, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
            ':id' => (int)$user['id'],
        ]);
        Http::json(200, ['ok' => true, 'displaySettings' => $normalized]);
    }

    // ==================== SHARED CATALOG PACKS ====================
    if ($route === '/catalog' && $method === 'GET') {
        $user = Auth::requireUser($pdo, false);
        Http::json(200, ['ok' => true, 'packs' => CatalogRepo::listPacks($pdo, $user)]);
    }

    if (preg_match('#^/catalog/(\d+)$#', $route, $m) && $method === 'GET') {
        $user = Auth::requireUser($pdo, false);
        $isAdmin = Auth::isAdmin($user);
        $pack = CatalogRepo::getPack($pdo, (int)$m[1], $isAdmin, $user);
        if ($pack === null) {
            Http::json(404, ['ok' => false, 'error' => 'Catalog pack not found.']);
        }
        Http::json(200, ['ok' => true, 'pack' => $pack]);
    }

    if ($route === '/catalog/import' && $method === 'POST') {
        $user = Auth::requireUser($pdo, true);
        $body = Http::readJsonBody();
        $packId = isset($body['packId']) ? (int)$body['packId'] : 0;
        if ($packId <= 0) {
            Http::json(400, ['ok' => false, 'error' => 'Valid packId is required.']);
        }
        $hasFreeSpace = array_key_exists('hasFreeSpace', $body) ? (bool)$body['hasFreeSpace'] : true;
        $customName = isset($body['name']) ? (string)$body['name'] : null;
        $themeId = isset($body['themeId']) ? (string)$body['themeId'] : null;
        $lib = CatalogRepo::importToUserLibrary($pdo, $user, $packId, $hasFreeSpace, $customName, $themeId);
        Http::json(201, ['ok' => true, 'library' => $lib]);
    }

    if ($route === '/catalog/save' && $method === 'POST') {
        $admin = Auth::requireAdmin($pdo, true);
        $body = Http::readJsonBody();
        $pack = CatalogRepo::savePack($pdo, (int)$admin['id'], $body);
        Http::json(200, ['ok' => true, 'pack' => $pack]);
    }

    if ($route === '/catalog/delete' && $method === 'POST') {
        $admin = Auth::requireAdmin($pdo, true);
        $body = Http::readJsonBody();
        $packId = isset($body['packId']) ? (int)$body['packId'] : 0;
        if ($packId <= 0) {
            Http::json(400, ['ok' => false, 'error' => 'Valid packId is required.']);
        }
        CatalogRepo::deletePack($pdo, (int)$admin['id'], $packId);
        Http::json(200, ['ok' => true]);
    }

    // ==================== ADMIN CATALOG BULK & ARCHIVE ENDPOINTS ====================
    if ($route === '/admin/catalog/limits' && $method === 'GET') {
        Auth::requireAdmin($pdo, false);
        Http::json(200, CatalogRepo::getUploadLimits());
    }

    if ($route === '/admin/catalog/bulk-tier' && $method === 'POST') {
        $admin = Auth::requireAdmin($pdo, true);
        $body = Http::readJsonBody();
        $res = CatalogRepo::bulkUpdateTier($pdo, (int)$admin['id'], is_array($body['packIds'] ?? null) ? $body['packIds'] : [], (string)($body['accessTier'] ?? ''));
        Http::json(200, array_merge(['ok' => true], $res));
    }

    if ($route === '/admin/catalog/delete-preview' && $method === 'POST') {
        Auth::requireAdmin($pdo, true);
        $body = Http::readJsonBody();
        $preview = CatalogRepo::bulkDeletePreview($pdo, is_array($body['packIds'] ?? null) ? $body['packIds'] : []);
        Http::json(200, array_merge(['ok' => true], $preview));
    }

    if ($route === '/admin/catalog/bulk-delete' && $method === 'POST') {
        $admin = Auth::requireAdmin($pdo, true);
        $body = Http::readJsonBody();
        $res = CatalogRepo::bulkDeletePacks($pdo, (int)$admin['id'], is_array($body['packIds'] ?? null) ? $body['packIds'] : []);
        Http::json(200, array_merge(['ok' => true], $res));
    }

    if ($route === '/admin/catalog/export' && $method === 'POST') {
        Auth::requireAdmin($pdo, true);
        $body = Http::readJsonBody();
        $packIds = is_array($body['packIds'] ?? null) ? $body['packIds'] : [];
        $dryRun = !empty($body['dryRun']);
        $res = CatalogRepo::exportPacksZip($pdo, $packIds, $dryRun);
        if ($dryRun) {
            Http::json(200, array_merge(['ok' => true], $res));
        }
        $zipPath = (string)($res['zipPath'] ?? '');
        $filename = (string)($res['filename'] ?? 'bingo-packs-export.zip');
        header('Content-Type: application/zip');
        header('Content-Disposition: attachment; filename="' . preg_replace('/[^a-zA-Z0-9._-]+/', '-', $filename) . '"');
        header('Content-Length: ' . (string)@filesize($zipPath));
        header('Cache-Control: no-store');
        readfile($zipPath);
        @unlink($zipPath);
        exit;
    }

    if ($route === '/admin/catalog/import-zip' && $method === 'POST') {
        $admin = Auth::requireAdmin($pdo, true);
        $conflictMode = (string)($_POST['conflictMode'] ?? 'ask');
        $res = CatalogRepo::importPacksZip($pdo, (int)$admin['id'], $_FILES['archive'] ?? [], $conflictMode);
        $status = (int)($res['httpStatus'] ?? 200);
        unset($res['httpStatus']);
        Http::json($status, $res);
    }

    // ==================== ADMIN-ONLY CURATED IMAGE UPLOADS ====================
    if ($route === '/curated/upload' && $method === 'POST') {
        $admin = Auth::requireAdmin($pdo, true);
        $folder = (string)($_POST['folder'] ?? ($_GET['folder'] ?? 'curated'));
        $uploaded = CuratedMedia::handleUpload($folder);
        AdminRepo::logAction($pdo, (int)$admin['id'], 'curated_media_upload', null, [
            'folder' => $folder,
            'count' => count($uploaded),
        ]);
        Http::json(201, ['ok' => true, 'uploaded' => $uploaded]);
    }

    if ($route === '/curated/list' && $method === 'GET') {
        Auth::requireAdmin($pdo, false);
        $folder = (string)($_GET['folder'] ?? '');
        Http::json(200, ['ok' => true, 'images' => CuratedMedia::listImages($folder)]);
    }

    // ==================== USER-OWNED LIBRARIES ====================
    if ($route === '/libraries' && $method === 'GET') {
        $user = Auth::requireUser($pdo, false);
        Http::json(200, ['ok' => true, 'libraries' => LibraryRepo::listForUser($pdo, (int)$user['id'])]);
    }

    if (preg_match('#^/libraries/(\d+)$#', $route, $m) && $method === 'GET') {
        $user = Auth::requireUser($pdo, false);
        $lib = LibraryRepo::getForUser($pdo, (int)$user['id'], (int)$m[1]);
        if ($lib === null) {
            Http::json(404, ['ok' => false, 'error' => 'Library not found.']);
        }
        Http::json(200, ['ok' => true, 'library' => $lib]);
    }

    if ($route === '/libraries/save' && $method === 'POST') {
        $user = Auth::requireUser($pdo, true);
        $body = Http::readJsonBody();
        $saved = LibraryRepo::saveForUser($pdo, $user, $body);
        Http::json(200, ['ok' => true, 'library' => $saved]);
    }

    if ($route === '/libraries/duplicate' && $method === 'POST') {
        $user = Auth::requireUser($pdo, true);
        $body = Http::readJsonBody();
        $srcId = isset($body['libraryId']) ? (int)$body['libraryId'] : 0;
        if ($srcId <= 0) {
            Http::json(400, ['ok' => false, 'error' => 'Valid libraryId is required.']);
        }
        $copy = LibraryRepo::duplicateForUser($pdo, $user, $srcId, isset($body['name']) ? (string)$body['name'] : null);
        Http::json(201, ['ok' => true, 'library' => $copy]);
    }

    if ($route === '/libraries/delete' && $method === 'POST') {
        $user = Auth::requireUser($pdo, true);
        $body = Http::readJsonBody();
        $libId = isset($body['libraryId']) ? (int)$body['libraryId'] : 0;
        if ($libId <= 0) {
            Http::json(400, ['ok' => false, 'error' => 'Valid libraryId is required.']);
        }
        LibraryRepo::deleteForUser($pdo, (int)$user['id'], $libId);
        Http::json(200, ['ok' => true]);
    }

    if ($route === '/libraries/paper-seeds/register' && $method === 'POST') {
        $user = Auth::requireUser($pdo, true);
        if (!Auth::isProUser($user)) {
            Http::json(403, [
                'ok' => false,
                'error' => 'Generating and registering printable paper cards requires a one-time Pro license.',
            ]);
        }
        $body = Http::readJsonBody();
        $libId = isset($body['libraryId']) ? (int)$body['libraryId'] : 0;
        $seeds = is_array($body['seeds'] ?? null) ? $body['seeds'] : [];
        if ($libId <= 0) {
            Http::json(400, ['ok' => false, 'error' => 'Valid libraryId is required.']);
        }
        $hasFreeSpace = array_key_exists('hasFreeSpace', $body) ? (bool)$body['hasFreeSpace'] : true;
        $res = LibraryRepo::registerPaperSeeds(
            $pdo,
            (int)$user['id'],
            $libId,
            $seeds,
            isset($body['batchLabel']) ? (string)$body['batchLabel'] : null,
            $hasFreeSpace
        );
        SessionRepo::syncPaperSeedsToActiveSessions($pdo, (int)$user['id'], $libId, $res['paperSeeds']);
        Http::json(200, array_merge(['ok' => true], $res));
    }

    if ($route === '/libraries/paper-seeds/clear' && $method === 'POST') {
        $user = Auth::requireUser($pdo, true);
        $body = Http::readJsonBody();
        $libId = isset($body['libraryId']) ? (int)$body['libraryId'] : 0;
        if ($libId <= 0) {
            Http::json(400, ['ok' => false, 'error' => 'Valid libraryId is required.']);
        }
        $cleared = LibraryRepo::clearPaperSeeds($pdo, (int)$user['id'], $libId);
        Http::json(200, ['ok' => true, 'clearedCount' => $cleared]);
    }

    // ==================== LIVE GAME SESSIONS (HOST AUTHENTICATED) ====================
    if ($route === '/sessions' && $method === 'GET') {
        $user = Auth::requireUser($pdo, false);
        $libId = isset($_GET['libraryId']) ? (int)$_GET['libraryId'] : null;
        Http::json(200, ['ok' => true, 'sessions' => SessionRepo::listForHost($pdo, (int)$user['id'], $libId)]);
    }

    if ($route === '/sessions/publish' && $method === 'POST') {
        $user = Auth::requireUser($pdo, true);
        $body = Http::readJsonBody();
        $session = SessionRepo::publish($pdo, $user, $body);
        Http::json(200, ['ok' => true, 'session' => $session]);
    }

    if ($route === '/sessions/progress' && $method === 'POST') {
        $user = Auth::requireUser($pdo, true);
        $body = Http::readJsonBody();
        $code = (string)($body['code'] ?? '');
        $drawn = is_array($body['drawnKeys'] ?? null) ? $body['drawnKeys'] : [];
        $res = SessionRepo::updateProgress($pdo, (int)$user['id'], $code, $drawn);
        Http::json(200, array_merge(['ok' => true], $res));
    }

    if (preg_match('#^/sessions/([A-Za-z0-9]{3,10})/ledger$#', $route, $m) && $method === 'GET') {
        $user = Auth::requireUser($pdo, false);
        $ledger = SessionRepo::getLedger($pdo, (int)$user['id'], $m[1]);
        Http::json(200, array_merge(['ok' => true], $ledger));
    }

    if (preg_match('#^/sessions/([A-Za-z0-9]{3,10})/poll$#', $route, $m) && $method === 'GET') {
        $user = Auth::requireUser($pdo, false);
        $poll = SessionRepo::pollForHost($pdo, (int)$user['id'], $m[1]);
        Http::json(200, $poll);
    }

    if (preg_match('#^/sessions/([A-Za-z0-9]{3,10})/host-join$#', $route, $m) && $method === 'POST') {
        $user = Auth::requireUser($pdo, true);
        $body = Http::readJsonBody();
        $res = SessionRepo::hostJoin(
            $pdo,
            $user,
            $m[1],
            isset($body['displayName']) ? (string)$body['displayName'] : null,
            isset($body['playerToken']) ? (string)$body['playerToken'] : null
        );
        Http::json(200, $res);
    }

    if (preg_match('#^/sessions/([A-Za-z0-9]{3,10})/claims/resolve$#', $route, $m) && $method === 'POST') {
        $user = Auth::requireUser($pdo, true);
        $body = Http::readJsonBody();
        $res = SessionRepo::resolveClaim($pdo, (int)$user['id'], $m[1], $body);
        Http::json(200, $res);
    }

    if (preg_match('#^/sessions/([A-Za-z0-9]{3,10})/new-round$#', $route, $m) && $method === 'POST') {
        $user = Auth::requireUser($pdo, true);
        $body = Http::readJsonBody();
        $session = SessionRepo::startNewRound($pdo, (int)$user['id'], $m[1], $body);
        Http::json(200, ['ok' => true, 'session' => $session]);
    }

    if (preg_match('#^/sessions/([A-Za-z0-9]{3,10})/display-sync$#', $route, $m) && $method === 'POST') {
        $user = Auth::requireUser($pdo, true);
        $body = Http::readJsonBody();
        $type = (string)($body['type'] ?? '');
        $payload = is_array($body['payload'] ?? null) ? $body['payload'] : [];
        $res = SessionRepo::pushDisplaySync($pdo, (int)$user['id'], $m[1], $type, $payload);
        Http::json(200, $res);
    }

    if ($route === '/sessions/end' && $method === 'POST') {
        $user = Auth::requireUser($pdo, true);
        $body = Http::readJsonBody();
        SessionRepo::endForHost($pdo, (int)$user['id'], (string)($body['code'] ?? ''));
        Http::json(200, ['ok' => true]);
    }

    // ==================== PUBLIC PLAYER ENDPOINTS (NO AUTH REQUIRED) ====================
    if ($route === '/play/info' && $method === 'GET') {
        $code = (string)($_GET['code'] ?? '');
        Http::json(200, ['ok' => true, 'info' => SessionRepo::publicGameInfo($pdo, $code)]);
    }

    if ($route === '/play/issue-card' && $method === 'POST') {
        $body = Http::readJsonBody();
        $code = (string)($body['code'] ?? ($_GET['code'] ?? ''));
        $existing = [];
        if (isset($body['existingSeeds']) && is_array($body['existingSeeds'])) {
            $existing = $body['existingSeeds'];
        } elseif (isset($body['existingSeed']) && (int)$body['existingSeed'] > 0) {
            $existing = [(int)$body['existingSeed']];
        }
        $displayName = isset($body['displayName']) ? (string)$body['displayName'] : null;
        $playerToken = isset($body['playerToken']) ? (string)$body['playerToken'] : null;
        $res = SessionRepo::publicIssueCard($pdo, $code, $existing, $displayName, $playerToken);
        Http::json(200, $res);
    }

    if ($route === '/play/leave' && $method === 'POST') {
        $body = Http::readJsonBody();
        $code = (string)($body['code'] ?? ($_GET['code'] ?? ''));
        $tok = (string)($body['playerToken'] ?? '');
        $mode = (string)($body['mode'] ?? 'leave');
        $res = SessionRepo::publicLeave($pdo, $code, $tok, $mode);
        Http::json(200, $res);
    }

    if ($route === '/play/claim-bingo' && $method === 'POST') {
        $body = Http::readJsonBody();
        $code = (string)($body['code'] ?? ($_GET['code'] ?? ''));
        $tok = (string)($body['playerToken'] ?? '');
        $res = SessionRepo::publicClaimBingo($pdo, $code, $tok);
        Http::json(201, $res);
    }

    if ($route === '/play/claim-status' && $method === 'GET') {
        $code = (string)($_GET['code'] ?? '');
        $claimId = isset($_GET['claimId']) ? (int)$_GET['claimId'] : 0;
        $tok = (string)($_GET['playerToken'] ?? '');
        $res = SessionRepo::publicClaimStatus($pdo, $code, $claimId, $tok);
        Http::json(200, $res);
    }

    if ($route === '/play/checkout' && $method === 'POST') {
        $body = Http::readJsonBody();
        $res = SessionRepo::publicCreateCheckout($pdo, $body);
        Http::json(200, $res);
    }

    if ($route === '/play/order-status' && $method === 'GET') {
        $code = (string)($_GET['code'] ?? '');
        $orderId = isset($_GET['orderId']) ? (int)$_GET['orderId'] : 0;
        $tok = (string)($_GET['playerToken'] ?? '');
        $res = SessionRepo::publicOrderStatus($pdo, $code, $orderId, $tok);
        Http::json(200, $res);
    }

    if ($route === '/webhooks/stripe' && $method === 'POST') {
        $rawBody = (string)file_get_contents('php://input');
        $sigHeader = Http::header('Stripe-Signature');
        $stripeCfg = SettingsRepo::getDecryptedStripeConfig($pdo);
        $webhookSecret = trim((string)($stripeCfg['stripeWebhookSecret'] ?? ''));
        if ($webhookSecret === '' || !StripeClient::verifyWebhookSignature($rawBody, $sigHeader, $webhookSecret)) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid Stripe webhook signature.']);
        }
        $event = json_decode($rawBody, true);
        if (!is_array($event)) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid webhook JSON payload.']);
        }
        if (($event['type'] ?? '') === 'checkout.session.completed') {
            $obj = $event['data']['object'] ?? [];
            $meta = is_array($obj['metadata'] ?? null) ? $obj['metadata'] : [];
            if ((string)($meta['order_type'] ?? '') === 'pro_store') {
                if (class_exists('\\BingoStudioPro\\ProStoreRepo')) {
                    $res = \BingoStudioPro\ProStoreRepo::fulfillStripeCheckout($pdo, is_array($obj) ? $obj : []);
                    Http::json(200, $res);
                }
                Http::json(503, ['ok' => false, 'error' => 'Pro store plugin is not loaded.']);
            }
            $stripeSessionId = is_array($obj) ? (string)($obj['id'] ?? '') : '';
            $res = SessionRepo::fulfillStripeOrder($pdo, $stripeSessionId);
            Http::json(200, $res);
        }
        Http::json(200, ['ok' => true, 'ignored' => true]);
    }

    // ==================== ADMIN ENDPOINTS (role === 'owner' | 'admin') ====================
    if ($route === '/admin/overview' && $method === 'GET') {
        Auth::requireAdmin($pdo, false);
        Http::json(200, ['ok' => true, 'overview' => AdminRepo::getOverview($pdo)]);
    }

    if ($route === '/admin/settings' && $method === 'GET') {
        Auth::requireAdmin($pdo, false);
        Http::json(200, ['ok' => true, 'settings' => SettingsRepo::getAdminSettings($pdo)]);
    }

    if ($route === '/admin/settings' && $method === 'PUT') {
        $admin = Auth::requireAdmin($pdo, true);
        $body = Http::readJsonBody();
        $saved = SettingsRepo::saveAdminSettings($pdo, $body);
        AdminRepo::logAction($pdo, (int)$admin['id'], 'settings_update', null, ['keys' => array_keys($body)]);
        Http::json(200, ['ok' => true, 'settings' => $saved]);
    }

    if ($route === '/admin/settings/logo' && $method === 'POST') {
        $admin = Auth::requireAdmin($pdo, true);
        $res = SettingsRepo::uploadBrandingLogo($pdo, $_FILES['logo'] ?? []);
        AdminRepo::logAction($pdo, (int)$admin['id'], 'settings_logo_upload', null, ['logoUrl' => $res['logoUrl']]);
        Http::json(200, $res);
    }

    if ($route === '/admin/settings/favicon' && $method === 'POST') {
        $admin = Auth::requireAdmin($pdo, true);
        $res = SettingsRepo::uploadBrandingFavicon($pdo, $_FILES['favicon'] ?? []);
        AdminRepo::logAction($pdo, (int)$admin['id'], 'settings_favicon_upload', null, ['faviconUrl' => $res['faviconUrl']]);
        Http::json(200, $res);
    }

    if ($route === '/admin/settings/generate-encryption-key' && $method === 'POST') {
        Auth::requireAdmin($pdo, true);
        $key = Crypto::generateKeyHex();
        $snippet = "'app_encryption_key' => '" . $key . "',";
        Http::json(200, [
            'ok' => true,
            'key' => $key,
            'snippet' => $snippet,
            'alreadyConfigured' => Crypto::hasEncryptionKey(),
        ]);
    }

    if ($route === '/admin/settings/test-email' && $method === 'POST') {
        $admin = Auth::requireAdmin($pdo, true);
        $body = Http::readJsonBody();
        $toEmail = trim((string)($body['toEmail'] ?? ($admin['email'] ?? '')));
        if ($toEmail === '' || !filter_var($toEmail, FILTER_VALIDATE_EMAIL)) {
            Http::json(400, ['ok' => false, 'error' => 'Please enter a valid recipient email address.']);
        }
        $branding = SettingsRepo::getPublicBranding($pdo);
        $siteName = (string)($branding['siteName'] ?: 'Ultimate Bingo Party');
        try {
            Mailer::send(
                $pdo,
                $toEmail,
                "Test email from {$siteName}",
                '<p>Your email gateway is configured and working properly.</p>',
                'Your email gateway is configured and working properly.'
            );
            AdminRepo::logAction($pdo, (int)$admin['id'], 'settings_test_email', null, ['toEmail' => $toEmail]);
            Http::json(200, ['ok' => true, 'sentTo' => $toEmail]);
        } catch (\Throwable $e) {
            Http::json(400, ['ok' => false, 'error' => $e->getMessage()]);
        }
    }

    if (preg_match('#^/admin/users/(\d+)/send-reset$#', $route, $m) && $method === 'POST') {
        $admin = Auth::requireAdmin($pdo, true);
        $targetId = (int)$m[1];
        if (!Mailer::isConfigured($pdo)) {
            Http::json(400, ['ok' => false, 'error' => 'Configure the Email Gateway in Settings before sending password resets.']);
        }
        $sel = $pdo->prepare('SELECT id, email, username FROM users WHERE id = :id LIMIT 1');
        $sel->execute([':id' => $targetId]);
        $target = $sel->fetch();
        if (!is_array($target)) {
            Http::json(404, ['ok' => false, 'error' => 'User not found.']);
        }
        $rawToken = Auth::createPasswordResetToken($pdo, $targetId);
        $branding = SettingsRepo::getPublicBranding($pdo);
        $siteName = (string)($branding['siteName'] ?: 'Ultimate Bingo Party');
        $domain = preg_replace('/^https?:\/\//i', '', rtrim((string)($branding['primaryDomain'] ?: 'ultimatebingo.party'), '/')) ?? 'ultimatebingo.party';
        $resetUrl = 'https://' . $domain . '/studio/?resetToken=' . rawurlencode($rawToken);
        $safeUser = htmlspecialchars((string)$target['username'], ENT_QUOTES, 'UTF-8');
        $safeSite = htmlspecialchars($siteName, ENT_QUOTES, 'UTF-8');
        $safeUrl = htmlspecialchars($resetUrl, ENT_QUOTES, 'UTF-8');
        try {
            Mailer::send(
                $pdo,
                (string)$target['email'],
                "Reset your {$siteName} password",
                "<p>Hi {$safeUser},</p><p>An administrator sent you a password reset link for {$safeSite}:</p><p><a href=\"{$safeUrl}\">Reset Password</a></p><p>This link expires in 30 minutes and can only be used once.</p>",
                "Hi {$target['username']},\n\nReset your {$siteName} password:\n{$resetUrl}\n\nThis link expires in 30 minutes and can only be used once."
            );
            AdminRepo::logAction($pdo, (int)$admin['id'], 'user_send_reset', $targetId, ['sentTo' => (string)$target['email']]);
            Http::json(200, ['ok' => true, 'sentTo' => (string)$target['email']]);
        } catch (\Throwable $e) {
            Http::json(400, ['ok' => false, 'error' => $e->getMessage()]);
        }
    }

    if ($route === '/admin/users' && $method === 'GET') {
        Auth::requireAdmin($pdo, false);
        Http::json(200, ['ok' => true, 'users' => AdminRepo::listUsers($pdo)]);
    }

    if (preg_match('#^/admin/users/(\d+)$#', $route, $m) && $method === 'GET') {
        Auth::requireAdmin($pdo, false);
        Http::json(200, array_merge(['ok' => true], AdminRepo::getUserDetail($pdo, (int)$m[1])));
    }

    if (preg_match('#^/admin/users/(\d+)$#', $route, $m) && $method === 'PATCH') {
        $admin = Auth::requireAdmin($pdo, true);
        $body = Http::readJsonBody();
        $updated = AdminRepo::updateUser($pdo, $admin, (int)$m[1], $body);
        Http::json(200, ['ok' => true, 'user' => $updated]);
    }

    if (preg_match('#^/admin/users/(\d+)/seller$#', $route, $m) && $method === 'POST') {
        $admin = Auth::requireAdmin($pdo, true);
        $body = Http::readJsonBody();
        $updated = AdminRepo::updateUser($pdo, $admin, (int)$m[1], ['canSellCards' => !empty($body['canSellCards'])]);
        Http::json(200, ['ok' => true, 'user' => $updated]);
    }

    if (preg_match('#^/admin/users/(\d+)/libraries/(\d+)$#', $route, $m) && $method === 'GET') {
        Auth::requireAdmin($pdo, false);
        $lib = AdminRepo::getUserLibrary($pdo, (int)$m[1], (int)$m[2]);
        Http::json(200, ['ok' => true, 'library' => $lib]);
    }

    if (preg_match('#^/admin/users/(\d+)/libraries/(\d+)$#', $route, $m) && $method === 'PUT') {
        $admin = Auth::requireAdmin($pdo, true);
        $body = Http::readJsonBody();
        $lib = AdminRepo::updateUserLibrary($pdo, (int)$admin['id'], (int)$m[1], (int)$m[2], $body);
        Http::json(200, ['ok' => true, 'library' => $lib]);
    }

    if ($route === '/admin/users/update' && $method === 'POST') {
        $admin = Auth::requireAdmin($pdo, true);
        $body = Http::readJsonBody();
        $updated = AdminRepo::updateUser($pdo, $admin, (int)($body['userId'] ?? 0), $body);
        Http::json(200, ['ok' => true, 'user' => $updated]);
    }

    if ($route === '/admin/users/delete' && $method === 'POST') {
        $admin = Auth::requireAdmin($pdo, true);
        $body = Http::readJsonBody();
        AdminRepo::deleteUser($pdo, (int)$admin['id'], (int)($body['userId'] ?? 0));
        Http::json(200, ['ok' => true]);
    }

    if ($route === '/admin/sessions' && $method === 'GET') {
        Auth::requireAdmin($pdo, false);
        Http::json(200, ['ok' => true, 'sessions' => AdminRepo::listActiveSessions($pdo)]);
    }

    if (preg_match('#^/admin/sessions/([A-Za-z0-9]{3,10})/end$#', $route, $m) && $method === 'POST') {
        $admin = Auth::requireAdmin($pdo, true);
        $res = AdminRepo::endUserSession($pdo, (int)$admin['id'], $m[1]);
        Http::json(200, $res);
    }

    if ($route === '/admin/sessions/end' && $method === 'POST') {
        $admin = Auth::requireAdmin($pdo, true);
        $body = Http::readJsonBody();
        AdminRepo::forceEndSession($pdo, (int)$admin['id'], (string)($body['code'] ?? ''));
        Http::json(200, ['ok' => true]);
    }

    if ($route === '/admin/audit' && $method === 'GET') {
        Auth::requireAdmin($pdo, false);
        $limit = isset($_GET['limit']) ? (int)$_GET['limit'] : 100;
        Http::json(200, ['ok' => true, 'audit' => AdminRepo::listAuditLog($pdo, $limit)]);
    }

    // Open-core commercial plugin hook (gitignored plugins/pro/bootstrap.php)
    if ($proPlugin !== null) {
        require_once $proPlugin;
    }

    Http::json(404, ['ok' => false, 'error' => 'Endpoint not found.', 'route' => $route]);
} catch (\PDOException $e) {
    error_log('[bingo-studio db] ' . $e->getMessage());
    Http::json(503, ['ok' => false, 'error' => 'Database temporarily unavailable.']);
} catch (\Throwable $e) {
    error_log('[bingo-studio err] ' . $e->getMessage());
    Http::json(500, ['ok' => false, 'error' => 'Internal server error.']);
}
