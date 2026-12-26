<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;

/**
 * Pure-PHP owner single-account Stripe Checkout & Webhook verification client.
 * Zero external Composer dependencies (uses built-in PHP cURL).
 */
final class StripeClient
{
    public static function isConfigured(PDO $pdo): bool
    {
        $cfg = SettingsRepo::getDecryptedStripeConfig($pdo);
        $sk = trim((string)($cfg['stripeSecretKey'] ?? ''));
        $pk = trim((string)($cfg['stripePublishableKey'] ?? ''));
        return str_starts_with($sk, 'sk_') && str_starts_with($pk, 'pk_');
    }

    /**
     * Creates a Stripe Checkout Session in mode=payment.
     *
     * @param array{
     *   productName: string,
     *   unitAmountCents: int,
     *   quantity: int,
     *   successUrl: string,
     *   cancelUrl: string,
     *   metadata?: array<string, string>,
     *   currency?: string
     * } $params
     * @return array<string, mixed>
     */
    public static function createCheckoutSession(PDO $pdo, array $params): array
    {
        if (!self::isConfigured($pdo)) {
            throw new \RuntimeException('Stripe payment processing is not configured on this server yet.');
        }
        if (!function_exists('curl_init')) {
            throw new \RuntimeException('PHP cURL extension is required for Stripe Checkout.');
        }
        $cfg = SettingsRepo::getDecryptedStripeConfig($pdo);
        $secretKey = trim((string)$cfg['stripeSecretKey']);

        $fields = [
            'mode' => 'payment',
            'success_url' => (string)$params['successUrl'],
            'cancel_url' => (string)$params['cancelUrl'],
            'line_items[0][price_data][currency]' => strtolower((string)($params['currency'] ?? 'usd')),
            'line_items[0][price_data][unit_amount]' => (string)max(50, (int)$params['unitAmountCents']),
            'line_items[0][price_data][product_data][name]' => mb_substr((string)$params['productName'], 0, 120),
            'line_items[0][quantity]' => (string)max(1, (int)$params['quantity']),
        ];

        if (!empty($params['metadata']) && is_array($params['metadata'])) {
            foreach ($params['metadata'] as $mk => $mv) {
                $fields['metadata[' . $mk . ']'] = (string)$mv;
            }
        }

        $ch = curl_init('https://api.stripe.com/v1/checkout/sessions');
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => http_build_query($fields),
            CURLOPT_HTTPHEADER => [
                'Authorization: Bearer ' . $secretKey,
                'Content-Type: application/x-www-form-urlencoded',
            ],
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 20,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);
        $resp = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err = curl_error($ch);
        curl_close($ch);

        if ($resp === false) {
            throw new \RuntimeException('Stripe API request failed: ' . $err);
        }
        $decoded = json_decode((string)$resp, true);
        if ($code < 200 || $code >= 300 || !is_array($decoded)) {
            $msg = is_array($decoded) && isset($decoded['error']['message'])
                ? (string)$decoded['error']['message']
                : ('HTTP ' . $code);
            throw new \RuntimeException('Stripe Checkout error: ' . $msg);
        }
        return $decoded;
    }

    /**
     * Verifies Stripe-Signature HMAC-SHA256 webhook header with 300s timestamp tolerance.
     */
    public static function verifyWebhookSignature(string $rawBody, string $sigHeader, string $webhookSecret): bool
    {
        $sigHeader = trim($sigHeader);
        $webhookSecret = trim($webhookSecret);
        if ($sigHeader === '' || $webhookSecret === '') {
            return false;
        }

        $timestamp = null;
        $signatures = [];
        foreach (explode(',', $sigHeader) as $part) {
            $kv = explode('=', trim($part), 2);
            if (count($kv) !== 2) {
                continue;
            }
            if ($kv[0] === 't' && ctype_digit($kv[1])) {
                $timestamp = (int)$kv[1];
            } elseif ($kv[0] === 'v1' && $kv[1] !== '') {
                $signatures[] = $kv[1];
            }
        }
        if ($timestamp === null || empty($signatures)) {
            return false;
        }
        if (abs(time() - $timestamp) > 300) {
            return false;
        }

        $signedPayload = $timestamp . '.' . $rawBody;
        $expected = hash_hmac('sha256', $signedPayload, $webhookSecret);
        foreach ($signatures as $sig) {
            if (hash_equals($expected, $sig)) {
                return true;
            }
        }
        return false;
    }
}
