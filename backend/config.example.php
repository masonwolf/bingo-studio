<?php
/**
 * Bingo Studio — Production Secrets & Database Configuration Template
 *
 * Production (HostMonster cPanel):
 *   Copy to /home2/<user>/bingo-secrets/config.php (OUTSIDE public_html)
 *   and set permissions to 0600.
 *
 * Local development:
 *   Copy to backend/config.local.php (gitignored).
 *
 * NEVER commit real credentials to Git.
 */
return [
    'app_env' => 'production',

    // MySQL (localhost only — do not expose port 3306 remotely)
    'db_host' => 'localhost',
    'db_port' => 3306,
    'db_name' => 'REPLACE_WITH_DATABASE_NAME',
    'db_user' => 'REPLACE_WITH_DB_USERNAME',
    'db_pass' => 'REPLACE_WITH_DB_PASSWORD',
    'db_charset' => 'utf8mb4',

    // 256-bit random hex signing/pepper key: php -r "echo bin2hex(random_bytes(32));"
    'app_secret' => 'REPLACE_WITH_64_HEX_CHARACTER_RANDOM_SECRET',

    // 64-char hex (32 bytes) for AES-256-GCM secret storage in site_settings
    'app_encryption_key' => '',

    // Optional Google Cast Custom Web Receiver Application ID (from cast.google.com/publish)
    'cast_app_id' => '',

    // Optional Google AdSense settings for Free-plan Web Studio banner (never shown in Player View / Cast TV)
    'studio_adsense_client' => '', // e.g. 'ca-pub-1234567890123456'
    'studio_adsense_slot' => '',   // e.g. '1234567890'

    // Optional SMTP settings (for password reset emails in Milestone 1+)
    'mail_from' => '',
    'smtp_host' => '',
    'smtp_port' => 587,
    'smtp_user' => '',
    'smtp_pass' => '',
];
