<?php
declare(strict_types=1);

namespace BingoStudio;

use PDO;

/**
 * Pure-PHP outbound email gateway supporting:
 *  - SMTP (stream_socket_client with STARTTLS / SSL / AUTH LOGIN)
 *  - SendGrid HTTP API (v3/mail/send)
 *  - Mailgun HTTP API (v3/{domain}/messages)
 *  - Postmark HTTP API (/email)
 *
 * Zero external Composer dependencies.
 */
final class Mailer
{
    public static function isConfigured(PDO $pdo): bool
    {
        $cfg = SettingsRepo::getDecryptedEmailConfig($pdo);
        $from = trim((string)($cfg['emailFromAddress'] ?? ''));
        if ($from === '' || !filter_var($from, FILTER_VALIDATE_EMAIL)) {
            return false;
        }
        $provider = strtolower(trim((string)($cfg['emailProvider'] ?? 'smtp')));
        $host = trim((string)($cfg['emailHost'] ?? ''));
        $pass = (string)($cfg['emailPassword'] ?? '');

        return match ($provider) {
            'smtp' => $host !== '',
            'sendgrid', 'postmark' => $pass !== '',
            'mailgun' => $host !== '' && $pass !== '',
            default => false,
        };
    }

    /**
     * Sends an email via the configured provider.
     *
     * @return array{ok: true}
     */
    public static function send(
        PDO $pdo,
        string $toEmail,
        string $subject,
        string $htmlBody,
        string $textBody
    ): array {
        $toEmail = trim($toEmail);
        if (!filter_var($toEmail, FILTER_VALIDATE_EMAIL)) {
            throw new \RuntimeException('Invalid recipient email address.');
        }

        $cfg = SettingsRepo::getDecryptedEmailConfig($pdo);
        if (!self::isConfigured($pdo)) {
            throw new \RuntimeException('Email gateway is not configured yet. Set a From Address and provider credentials in Admin → Settings.');
        }

        $provider = strtolower(trim((string)($cfg['emailProvider'] ?? 'smtp')));
        $fromEmail = trim((string)$cfg['emailFromAddress']);
        $fromName = trim((string)($cfg['emailFromName'] ?? 'Ultimate Bingo Party'));
        if ($fromName === '') {
            $fromName = 'Ultimate Bingo Party';
        }

        return match ($provider) {
            'smtp' => self::sendSmtp($cfg, $fromEmail, $fromName, $toEmail, $subject, $htmlBody, $textBody),
            'sendgrid' => self::sendSendGrid($cfg, $fromEmail, $fromName, $toEmail, $subject, $htmlBody, $textBody),
            'mailgun' => self::sendMailgun($cfg, $fromEmail, $fromName, $toEmail, $subject, $htmlBody, $textBody),
            'postmark' => self::sendPostmark($cfg, $fromEmail, $fromName, $toEmail, $subject, $htmlBody, $textBody),
            default => throw new \RuntimeException('Unsupported email provider: ' . $provider),
        };
    }

    /**
     * @param array<string, mixed> $cfg
     * @return array{ok: true}
     */
    private static function sendSmtp(
        array $cfg,
        string $fromEmail,
        string $fromName,
        string $toEmail,
        string $subject,
        string $htmlBody,
        string $textBody
    ): array {
        $host = trim((string)($cfg['emailHost'] ?? ''));
        $port = max(1, min(65535, (int)($cfg['emailPort'] ?? 587)));
        $enc = strtolower(trim((string)($cfg['emailEncryption'] ?? 'tls')));
        $user = (string)($cfg['emailUsername'] ?? '');
        $pass = (string)($cfg['emailPassword'] ?? '');

        $remote = ($enc === 'ssl') ? "ssl://{$host}:{$port}" : "tcp://{$host}:{$port}";
        $ctx = stream_context_create([
            'ssl' => [
                'verify_peer' => true,
                'verify_peer_name' => true,
                'allow_self_signed' => false,
            ],
        ]);
        $errno = 0;
        $errstr = '';
        $fp = @stream_socket_client($remote, $errno, $errstr, 15, STREAM_CLIENT_CONNECT, $ctx);
        if (!is_resource($fp)) {
            throw new \RuntimeException("SMTP connection failed ({$host}:{$port}): {$errstr}");
        }
        stream_set_timeout($fp, 15);

        $read = static function () use ($fp): string {
            $data = '';
            while (($line = fgets($fp, 515)) !== false) {
                $data .= $line;
                if (isset($line[3]) && $line[3] === ' ') {
                    break;
                }
            }
            return $data;
        };
        $expect = static function (string $resp, array $codes, string $step): void {
            $code = (int)substr(trim($resp), 0, 3);
            if (!in_array($code, $codes, true)) {
                throw new \RuntimeException("SMTP {$step} failed: " . trim($resp));
            }
        };
        $cmd = static function (string $command, array $codes, string $step) use ($fp, $read, $expect): string {
            fwrite($fp, $command . "\r\n");
            $resp = $read();
            $expect($resp, $codes, $step);
            return $resp;
        };

        try {
            $expect($read(), [220], 'greeting');
            $ehloHost = preg_replace('/[^a-zA-Z0-9.-]/', '', (string)($_SERVER['SERVER_NAME'] ?? 'localhost')) ?: 'localhost';
            $cmd("EHLO {$ehloHost}", [250], 'EHLO');

            if ($enc === 'tls') {
                $cmd('STARTTLS', [220], 'STARTTLS');
                $cryptoOk = @stream_socket_enable_crypto($fp, true, STREAM_CRYPTO_METHOD_TLS_CLIENT);
                if ($cryptoOk !== true) {
                    throw new \RuntimeException('SMTP STARTTLS negotiation failed.');
                }
                $cmd("EHLO {$ehloHost}", [250], 'EHLO after STARTTLS');
            }

            if ($user !== '' || $pass !== '') {
                $cmd('AUTH LOGIN', [334], 'AUTH LOGIN');
                $cmd(base64_encode($user), [334], 'AUTH username');
                $cmd(base64_encode($pass), [235], 'AUTH password');
            }

            $cmd("MAIL FROM:<{$fromEmail}>", [250], 'MAIL FROM');
            $cmd("RCPT TO:<{$toEmail}>", [250, 251], 'RCPT TO');
            $cmd('DATA', [354], 'DATA');

            $boundary = 'b_' . bin2hex(random_bytes(12));
            $safeFromName = self::encodeHeader($fromName);
            $safeSubject = self::encodeHeader($subject);
            $msgId = '<' . bin2hex(random_bytes(12)) . '@' . $ehloHost . '>';
            $headers = [
                "Date: " . date('r'),
                "Message-ID: {$msgId}",
                "From: {$safeFromName} <{$fromEmail}>",
                "To: <{$toEmail}>",
                "Subject: {$safeSubject}",
                "MIME-Version: 1.0",
                "Content-Type: multipart/alternative; boundary=\"{$boundary}\"",
            ];
            $bodyLines = [
                "--{$boundary}",
                "Content-Type: text/plain; charset=UTF-8",
                "Content-Transfer-Encoding: base64",
                "",
                chunk_split(base64_encode($textBody)),
                "--{$boundary}",
                "Content-Type: text/html; charset=UTF-8",
                "Content-Transfer-Encoding: base64",
                "",
                chunk_split(base64_encode($htmlBody)),
                "--{$boundary}--",
            ];
            $message = implode("\r\n", $headers) . "\r\n\r\n" . implode("\r\n", $bodyLines);
            // Dot-stuff lines beginning with '.'
            $message = preg_replace('/^\./m', '..', $message) ?? $message;
            fwrite($fp, $message . "\r\n.\r\n");
            $expect($read(), [250], 'DATA send');
            @fwrite($fp, "QUIT\r\n");
            @fclose($fp);
            return ['ok' => true];
        } catch (\Throwable $e) {
            @fwrite($fp, "QUIT\r\n");
            @fclose($fp);
            throw $e;
        }
    }

    /**
     * @param array<string, mixed> $cfg
     * @return array{ok: true}
     */
    private static function sendSendGrid(
        array $cfg,
        string $fromEmail,
        string $fromName,
        string $toEmail,
        string $subject,
        string $htmlBody,
        string $textBody
    ): array {
        $apiKey = (string)($cfg['emailPassword'] ?? '');
        $payload = [
            'personalizations' => [[
                'to' => [['email' => $toEmail]],
                'subject' => $subject,
            ]],
            'from' => ['email' => $fromEmail, 'name' => $fromName],
            'content' => [
                ['type' => 'text/plain', 'value' => $textBody],
                ['type' => 'text/html', 'value' => $htmlBody],
            ],
        ];
        self::httpPost(
            'https://api.sendgrid.com/v3/mail/send',
            json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
            [
                'Authorization: Bearer ' . $apiKey,
                'Content-Type: application/json',
            ],
            [200, 202],
            'SendGrid'
        );
        return ['ok' => true];
    }

    /**
     * @param array<string, mixed> $cfg
     * @return array{ok: true}
     */
    private static function sendMailgun(
        array $cfg,
        string $fromEmail,
        string $fromName,
        string $toEmail,
        string $subject,
        string $htmlBody,
        string $textBody
    ): array {
        $apiKey = (string)($cfg['emailPassword'] ?? '');
        $domainOrHost = trim((string)($cfg['emailHost'] ?? ''));
        if (str_starts_with($domainOrHost, 'http://') || str_starts_with($domainOrHost, 'https://')) {
            $url = rtrim($domainOrHost, '/') . '/messages';
        } else {
            $cleanDomain = preg_replace('/^api\./i', '', $domainOrHost) ?? $domainOrHost;
            $url = 'https://api.mailgun.net/v3/' . rawurlencode($cleanDomain) . '/messages';
        }
        $fields = http_build_query([
            'from' => "{$fromName} <{$fromEmail}>",
            'to' => $toEmail,
            'subject' => $subject,
            'text' => $textBody,
            'html' => $htmlBody,
        ]);
        self::httpPost(
            $url,
            $fields,
            ['Content-Type: application/x-www-form-urlencoded'],
            [200, 201, 202],
            'Mailgun',
            'api:' . $apiKey
        );
        return ['ok' => true];
    }

    /**
     * @param array<string, mixed> $cfg
     * @return array{ok: true}
     */
    private static function sendPostmark(
        array $cfg,
        string $fromEmail,
        string $fromName,
        string $toEmail,
        string $subject,
        string $htmlBody,
        string $textBody
    ): array {
        $token = (string)($cfg['emailPassword'] ?? '');
        $payload = [
            'From' => "{$fromName} <{$fromEmail}>",
            'To' => $toEmail,
            'Subject' => $subject,
            'HtmlBody' => $htmlBody,
            'TextBody' => $textBody,
        ];
        self::httpPost(
            'https://api.postmarkapp.com/email',
            json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
            [
                'Accept: application/json',
                'Content-Type: application/json',
                'X-Postmark-Server-Token: ' . $token,
            ],
            [200],
            'Postmark'
        );
        return ['ok' => true];
    }

    /**
     * @param array<int, string> $headers
     * @param array<int, int> $expectedCodes
     */
    private static function httpPost(
        string $url,
        string $body,
        array $headers,
        array $expectedCodes,
        string $label,
        ?string $basicAuth = null
    ): string {
        if (!function_exists('curl_init')) {
            throw new \RuntimeException('PHP cURL extension is required for ' . $label . ' email delivery.');
        }
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 20,
            CURLOPT_CONNECTTIMEOUT => 10,
            CURLOPT_SSL_VERIFYPEER => true,
        ]);
        if ($basicAuth !== null) {
            curl_setopt($ch, CURLOPT_USERPWD, $basicAuth);
        }
        $resp = curl_exec($ch);
        $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $err = curl_error($ch);
        curl_close($ch);

        if ($resp === false) {
            throw new \RuntimeException("{$label} request failed: {$err}");
        }
        if (!in_array($code, $expectedCodes, true)) {
            $snippet = mb_substr(trim((string)$resp), 0, 240);
            throw new \RuntimeException("{$label} returned HTTP {$code}: {$snippet}");
        }
        return (string)$resp;
    }

    private static function encodeHeader(string $value): string
    {
        $clean = str_replace(["\r", "\n"], ' ', $value);
        if (preg_match('/^[\x20-\x7E]*$/', $clean)) {
            return $clean;
        }
        return '=?UTF-8?B?' . base64_encode($clean) . '?=';
    }
}
