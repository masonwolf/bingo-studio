<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;

/**
 * Owner-only administration queries & mutations with mandatory audit logging.
 */
final class AdminRepo
{
    public static function logAction(PDO $pdo, int $adminId, string $action, ?int $targetUserId = null, array $detail = []): void
    {
        $stmt = $pdo->prepare(
            'INSERT INTO admin_audit_log (admin_user_id, action, target_user_id, detail_json)
             VALUES (:aid, :act, :tid, :det)'
        );
        $stmt->execute([
            ':aid' => $adminId,
            ':act' => mb_substr($action, 0, 80),
            ':tid' => $targetUserId,
            ':det' => empty($detail) ? null : json_encode($detail, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
        ]);
    }

    /**
     * @return array<string, int>
     */
    public static function getOverview(PDO $pdo): array
    {
        return [
            'usersTotal' => (int)$pdo->query('SELECT COUNT(*) FROM users')->fetchColumn(),
            'usersActive' => (int)$pdo->query("SELECT COUNT(*) FROM users WHERE status = 'active'")->fetchColumn(),
            'usersSuspended' => (int)$pdo->query("SELECT COUNT(*) FROM users WHERE status = 'suspended'")->fetchColumn(),
            'usersPro' => (int)$pdo->query("SELECT COUNT(*) FROM users WHERE plan = 'pro' OR role = 'owner'")->fetchColumn(),
            'librariesTotal' => (int)$pdo->query('SELECT COUNT(*) FROM libraries')->fetchColumn(),
            'catalogPacksTotal' => (int)$pdo->query('SELECT COUNT(*) FROM catalog_packs')->fetchColumn(),
            'catalogPacksPublished' => (int)$pdo->query('SELECT COUNT(*) FROM catalog_packs WHERE is_published = 1')->fetchColumn(),
            'activeSessionsTotal' => (int)$pdo->query("SELECT COUNT(*) FROM game_sessions WHERE status = 'active' AND expires_at > UTC_TIMESTAMP()")->fetchColumn(),
            'activeApiTokens' => (int)$pdo->query('SELECT COUNT(*) FROM user_api_tokens WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at > UTC_TIMESTAMP())')->fetchColumn(),
        ];
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public static function listUsers(PDO $pdo): array
    {
        $sql = "
            SELECT
                u.id,
                u.email,
                u.username,
                u.role,
                u.plan,
                u.plan_purchased_at,
                u.status,
                u.max_libraries,
                u.stripe_onboarding_complete,
                u.last_login_at,
                u.created_at,
                (SELECT COUNT(*) FROM libraries l WHERE l.owner_user_id = u.id) AS library_count,
                (SELECT COUNT(*) FROM game_sessions gs WHERE gs.host_user_id = u.id AND gs.status = 'active' AND gs.expires_at > UTC_TIMESTAMP()) AS active_session_count,
                (SELECT COUNT(*) FROM user_api_tokens t WHERE t.user_id = u.id AND t.revoked_at IS NULL AND (t.expires_at IS NULL OR t.expires_at > UTC_TIMESTAMP())) AS active_token_count
            FROM users u
            ORDER BY (u.role = 'owner') DESC, u.created_at DESC
        ";
        $rows = $pdo->query($sql)->fetchAll();
        $out = [];
        foreach ($rows as $r) {
            $out[] = [
                'id' => (int)$r['id'],
                'email' => (string)$r['email'],
                'username' => (string)$r['username'],
                'role' => (string)$r['role'],
                'plan' => ((string)$r['role'] === 'owner') ? 'pro' : ((($r['plan'] ?? 'free') === 'pro') ? 'pro' : 'free'),
                'planPurchasedAt' => $r['plan_purchased_at'] ?? null,
                'status' => (string)$r['status'],
                'maxLibraries' => (int)$r['max_libraries'],
                'stripeOnboardingComplete' => !empty($r['stripe_onboarding_complete']),
                'libraryCount' => (int)$r['library_count'],
                'activeSessionCount' => (int)$r['active_session_count'],
                'activeTokenCount' => (int)$r['active_token_count'],
                'lastLoginAt' => $r['last_login_at'],
                'createdAt' => $r['created_at'],
            ];
        }
        return $out;
    }

    /**
     * @param array<string, mixed> $body
     * @return array<string, mixed>
     */
    public static function updateUser(PDO $pdo, int $adminId, array $body): array
    {
        $targetId = isset($body['userId']) ? (int)$body['userId'] : 0;
        if ($targetId <= 0) {
            Http::json(400, ['ok' => false, 'error' => 'Valid userId is required.']);
        }

        $sel = $pdo->prepare('SELECT * FROM users WHERE id = :id LIMIT 1');
        $sel->execute([':id' => $targetId]);
        $target = $sel->fetch();
        if (!is_array($target)) {
            Http::json(404, ['ok' => false, 'error' => 'User not found.']);
        }

        $updates = [];
        $params = [':id' => $targetId];
        $audit = [];

        if (isset($body['status']) && is_string($body['status'])) {
            $newStatus = $body['status'];
            if (!in_array($newStatus, ['active', 'suspended'], true)) {
                Http::json(400, ['ok' => false, 'error' => 'Status must be active or suspended.']);
            }
            if ($targetId === $adminId && $newStatus !== 'active') {
                Http::json(400, ['ok' => false, 'error' => 'You cannot suspend your own owner account.']);
            }
            if ((string)$target['role'] === 'owner' && $newStatus !== 'active') {
                Http::json(400, ['ok' => false, 'error' => 'Owner accounts cannot be suspended.']);
            }
            $updates[] = 'status = :status';
            $params[':status'] = $newStatus;
            $audit['status'] = $newStatus;

            if ($newStatus === 'suspended') {
                // Immediately revoke all API tokens for suspended user
                $rev = $pdo->prepare('UPDATE user_api_tokens SET revoked_at = UTC_TIMESTAMP() WHERE user_id = :uid AND revoked_at IS NULL');
                $rev->execute([':uid' => $targetId]);
            }
        }

        if (isset($body['plan']) && is_string($body['plan'])) {
            $newPlan = strtolower(trim($body['plan']));
            if (!in_array($newPlan, ['free', 'pro'], true)) {
                Http::json(400, ['ok' => false, 'error' => 'Plan must be free or pro.']);
            }
            if ((string)$target['role'] === 'owner' && $newPlan !== 'pro') {
                Http::json(400, ['ok' => false, 'error' => 'Owner accounts always have Pro entitlements.']);
            }
            $updates[] = 'plan = :plan';
            $updates[] = ($newPlan === 'pro') ? 'plan_purchased_at = COALESCE(plan_purchased_at, UTC_TIMESTAMP())' : 'plan_purchased_at = NULL';
            $params[':plan'] = $newPlan;
            $audit['plan'] = $newPlan;
        }

        if (isset($body['maxLibraries'])) {
            $maxLibs = (int)$body['maxLibraries'];
            if ($maxLibs < 1 || $maxLibs > 1000) {
                Http::json(400, ['ok' => false, 'error' => 'maxLibraries must be between 1 and 1000.']);
            }
            $updates[] = 'max_libraries = :max_libs';
            $params[':max_libs'] = $maxLibs;
            $audit['maxLibraries'] = $maxLibs;
        }

        if (isset($body['resetPassword']) && is_string($body['resetPassword']) && $body['resetPassword'] !== '') {
            $newPw = $body['resetPassword'];
            if (strlen($newPw) < 8 || strlen($newPw) > 128) {
                Http::json(400, ['ok' => false, 'error' => 'Temporary password must be at least 8 characters.']);
            }
            $updates[] = 'password_hash = :pw_hash';
            $params[':pw_hash'] = Auth::hashPassword($newPw);
            $audit['passwordReset'] = true;

            $rev = $pdo->prepare('UPDATE user_api_tokens SET revoked_at = UTC_TIMESTAMP() WHERE user_id = :uid AND revoked_at IS NULL');
            $rev->execute([':uid' => $targetId]);
        }

        if (empty($updates)) {
            Http::json(400, ['ok' => false, 'error' => 'No valid fields provided to update.']);
        }

        $sql = 'UPDATE users SET ' . implode(', ', $updates) . ' WHERE id = :id';
        $upd = $pdo->prepare($sql);
        $upd->execute($params);

        self::logAction($pdo, $adminId, 'user_update', $targetId, $audit);

        $sel->execute([':id' => $targetId]);
        $fresh = $sel->fetch();
        return Auth::publicUser($fresh);
    }

    public static function deleteUser(PDO $pdo, int $adminId, int $targetId): void
    {
        if ($targetId <= 0) {
            Http::json(400, ['ok' => false, 'error' => 'Valid userId is required.']);
        }
        if ($targetId === $adminId) {
            Http::json(400, ['ok' => false, 'error' => 'You cannot delete your own owner account.']);
        }
        $sel = $pdo->prepare('SELECT id, username, email, role FROM users WHERE id = :id LIMIT 1');
        $sel->execute([':id' => $targetId]);
        $target = $sel->fetch();
        if (!is_array($target)) {
            Http::json(404, ['ok' => false, 'error' => 'User not found.']);
        }
        if ((string)$target['role'] === 'owner') {
            Http::json(400, ['ok' => false, 'error' => 'Owner accounts cannot be deleted through the API.']);
        }

        $del = $pdo->prepare('DELETE FROM users WHERE id = :id');
        $del->execute([':id' => $targetId]);

        self::logAction($pdo, $adminId, 'user_delete', null, [
            'deletedUserId' => $targetId,
            'username' => (string)$target['username'],
            'email' => (string)$target['email'],
        ]);
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public static function listActiveSessions(PDO $pdo): array
    {
        $sql = "
            SELECT
                gs.id,
                gs.code,
                gs.started,
                gs.drawn_keys_json,
                gs.card_price_cents,
                gs.max_cards_per_player,
                gs.created_at,
                gs.updated_at,
                gs.expires_at,
                u.username AS host_username,
                l.name AS library_name,
                (SELECT COUNT(*) FROM session_issued_seeds s WHERE s.session_id = gs.id AND s.source = 'mobile') AS mobile_cards,
                (SELECT COUNT(*) FROM session_issued_seeds s WHERE s.session_id = gs.id AND s.source = 'paper') AS paper_cards
            FROM game_sessions gs
            INNER JOIN users u ON u.id = gs.host_user_id
            INNER JOIN libraries l ON l.id = gs.library_id
            WHERE gs.status = 'active' AND gs.expires_at > UTC_TIMESTAMP()
            ORDER BY gs.updated_at DESC
            LIMIT 200
        ";
        $rows = $pdo->query($sql)->fetchAll();
        $out = [];
        foreach ($rows as $r) {
            $drawn = [];
            if (!empty($r['drawn_keys_json']) && is_string($r['drawn_keys_json'])) {
                $d = json_decode($r['drawn_keys_json'], true);
                if (is_array($d)) {
                    $drawn = $d;
                }
            }
            $out[] = [
                'id' => (int)$r['id'],
                'code' => (string)$r['code'],
                'hostUsername' => (string)$r['host_username'],
                'libraryName' => (string)$r['library_name'],
                'started' => !empty($r['started']),
                'drawnCount' => count($drawn),
                'mobileCards' => (int)$r['mobile_cards'],
                'paperCards' => (int)$r['paper_cards'],
                'cardPriceCents' => (int)$r['card_price_cents'],
                'maxCardsPerPlayer' => (int)$r['max_cards_per_player'],
                'updatedAt' => $r['updated_at'],
                'expiresAt' => $r['expires_at'],
            ];
        }
        return $out;
    }

    public static function forceEndSession(PDO $pdo, int $adminId, string $code): void
    {
        $clean = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', $code) ?? '');
        if (strlen($clean) < 3) {
            Http::json(400, ['ok' => false, 'error' => 'Invalid game code.']);
        }
        $sel = $pdo->prepare('SELECT id, host_user_id FROM game_sessions WHERE code = :code LIMIT 1');
        $sel->execute([':code' => $clean]);
        $row = $sel->fetch();
        if (!is_array($row)) {
            Http::json(404, ['ok' => false, 'error' => 'Session not found.']);
        }
        $del = $pdo->prepare('DELETE FROM game_sessions WHERE id = :id');
        $del->execute([':id' => (int)$row['id']]);
        SessionRepo::deleteLiveHeartbeat($clean);

        self::logAction($pdo, $adminId, 'session_force_end', (int)$row['host_user_id'], ['code' => $clean]);
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    public static function listAuditLog(PDO $pdo, int $limit = 100): array
    {
        $limit = max(1, min(200, $limit));
        $sql = "
            SELECT
                a.id,
                a.action,
                a.detail_json,
                a.created_at,
                au.username AS admin_username,
                tu.username AS target_username
            FROM admin_audit_log a
            INNER JOIN users au ON au.id = a.admin_user_id
            LEFT JOIN users tu ON tu.id = a.target_user_id
            ORDER BY a.id DESC
            LIMIT {$limit}
        ";
        $rows = $pdo->query($sql)->fetchAll();
        $out = [];
        foreach ($rows as $r) {
            $detail = null;
            if (!empty($r['detail_json']) && is_string($r['detail_json'])) {
                $detail = json_decode($r['detail_json'], true);
            }
            $out[] = [
                'id' => (int)$r['id'],
                'action' => (string)$r['action'],
                'adminUsername' => (string)$r['admin_username'],
                'targetUsername' => $r['target_username'] ? (string)$r['target_username'] : null,
                'detail' => $detail,
                'createdAt' => $r['created_at'],
            ];
        }
        return $out;
    }
}
