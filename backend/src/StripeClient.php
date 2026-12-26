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
     * Supports either single-item params (productName, unitAmountCents, quantity)
     * or multi-item params (lineItems array).
     *
     * @param array{
     *   productName?: string,
     *   unitAmountCents?: int,
     *   quantity?: int,
     *   lineItems?: array<int, array{name: string, description?: ?string, unitAmountCents: int, quantity: int, currency?: ?string}>,
     *   automaticTax?: bool,
     *   customerEmail?: string,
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

        $defaultCurrency = strtolower((string)($params['currency'] ?? 'usd'));
        $fields = [
            'mode' => 'payment',
            'success_url' => (string)$params['successUrl'],
            'cancel_url' => (string)$params['cancelUrl'],
        ];

        if (!empty($params['lineItems']) && is_array($params['lineItems'])) {
            $idx = 0;
            foreach ($params['lineItems'] as $item) {
                if (!is_array($item)) {
                    continue;
                }
                $curr = strtolower(trim((string)($item['currency'] ?? $defaultCurrency)));
                if ($curr === '') {
                    $curr = $defaultCurrency;
                }
                $fields["line_items[{$idx}][price_data][currency]"] = $curr;
                $fields["line_items[{$idx}][price_data][unit_amount]"] = (string)max(50, (int)($item['unitAmountCents'] ?? 0));
                $fields["line_items[{$idx}][price_data][product_data][name]"] = mb_substr((string)($item['name'] ?? 'Item'), 0, 120);
                $desc = isset($item['description']) && is_string($item['description']) ? trim($item['description']) : '';
                if ($desc !== '') {
                    $fields["line_items[{$idx}][price_data][product_data][description]"] = mb_substr($desc, 0, 300);
                }
                $fields["line_items[{$idx}][quantity]"] = (string)max(1, (int)($item['quantity'] ?? 1));
                $idx++;
            }
            if ($idx === 0) {
                throw new \RuntimeException('At least one checkout line item is required.');
            }
        } else {
            $fields['line_items[0][price_data][currency]'] = $defaultCurrency;
            $fields['line_items[0][price_data][unit_amount]'] = (string)max(50, (int)$params['unitAmountCents']);
            $fields['line_items[0][price_data][product_data][name]'] = mb_substr((string)$params['productName'], 0, 120);
            $fields['line_items[0][quantity]'] = (string)max(1, (int)$params['quantity']);
        }

        if (!empty($params['automaticTax'])) {
            $fields['automatic_tax[enabled]'] = 'true';
        }
        $customerEmail = isset($params['customerEmail']) && is_string($params['customerEmail'])
            ? trim($params['customerEmail'])
            : '';
        if ($customerEmail !== '') {
            $fields['customer_email'] = $customerEmail;
        }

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
