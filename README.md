# Ultimate Bingo Party

A multi-user custom bingo platform for in-person events—combining a web-based Library & Printable PDF Studio, dedicated Admin Portal, stateless mobile player cards, a 2-screen Audience Display / Google Cast Web Receiver, and a native Android Caller companion app.

## License & Self-Hosting

Licensed under the **[PolyForm Shield License 1.0.0](LICENSE.md)** (`PolyForm-Shield-1.0.0`).
Single organizations, hobbyists, charities, and venues running their own events may read, modify, and self-host this software with no warranty. Providing a competing product or paid service built around this software is prohibited.

### Attribution

See [`NOTICE`](NOTICE). Deployments and distributions must keep the `"Powered by Ultimate Bingo Party"` footer on printed cards and the `"Powered by Ultimate Bingo Party"` link on electronic player cards intact.

## Key Features

- **Web Studio (`/studio/`):** Multi-user library builder, custom column headers/colors, printable PDF card generator, live caller, and display settings.
- **Unified Sign-In (`/login`):** Shared login experience with support for session cookies (web) and revocable Bearer API tokens (Android Caller).
- **Admin Portal (`/admin/`):** Multi-admin user management, Free/Pro toggles, live session oversight, site branding & theme presets, and audit logs.
- **Mandatory TOTP 2FA:** Admin and owner accounts enforce RFC 6238 Authenticator App 2FA with single-use recovery codes.
- **Unified FREE Space Toggle:** Toggle center `FREE` space consistently across Libraries, Live Game Sessions, Paper Card Seeds, and Player Cards.
- **Catalog Pack `.zip` Import/Export:** Bulk export and import catalog packs with bundled images (see [`docs/PACK-ARCHIVE-FORMAT.md`](docs/PACK-ARCHIVE-FORMAT.md)).
- **Site Branding & Theme Presets:** Live logo/favicon upload, site name/tagline, primary domain, and color themes served publicly via `/api/v1/branding`.
- **Email Gateway (`Mailer.php`):** Zero-dependency pure-PHP delivery supporting **SMTP** (STARTTLS/SSL/AUTH LOGIN), **SendGrid**, **Mailgun**, and **Postmark**—powering test emails, 30-minute single-use password reset links, and optional 24-hour email confirmation on signup.
- **Owner Single-Account Stripe Gateway (`StripeClient.php`):** Pure-PHP Checkout Session creation and HMAC-SHA256 webhook fulfillment (`/api/v1/webhooks/stripe`) for paid digital cards (enforcing `$1.00` minimum and `$0.25` increments).
- **Platform Constants (`backend/src/Constants.php`):** Immutable defaults (max cards per player, player name length, session expiry hours) kept cleanly in code.

## Architecture Overview

```text
ultimate-bingo-party/
├── LICENSE.md                # PolyForm Shield 1.0.0
├── docs/
│   ├── ROADMAP.md            # Delivery checklist
│   ├── SCHEMA.md             # MySQL multi-tenant schema design
│   ├── PACK-ARCHIVE-FORMAT.md# .zip catalog pack archive spec
│   └── CAST-PROTOCOL.md      # Google Cast custom JSON namespace spec
├── backend/
│   ├── config.example.php    # Production / local secrets template
│   ├── migrations/           # Numbered InnoDB utf8mb4 SQL migrations (001–008)
│   ├── src/                  # Pure-PHP 8.2 PDO backend (zero Composer deps)
│   └── public/api/v1/        # Versioned REST API entrypoints
├── web/                      # Web Studio (/studio/), Admin (/admin/), Player (/), Display & Cast Receiver
│   └── assets/curated/       # Bundled royalty-free starter pack images
└── android/                  # Native Android Caller App (Kotlin + Jetpack Compose + Google Cast)
```

## Production Secrets Setup (Shared cPanel / HostMonster)

Database credentials and encryption keys are **never** stored inside `public_html/` or committed to Git.

1. Create a folder **outside** your web root: `/home2/<user>/bingo-secrets/config.php` (`chmod 0600`).
2. Copy the structure from [`backend/config.example.php`](backend/config.example.php) and fill in your `localhost` MySQL credentials and a random 64-hex-character `app_secret`.
3. Add a 64-hex-character `app_encryption_key` to `config.php` (you can generate one right inside **Admin → Settings → Security**) so SMTP passwords, API keys, and Stripe secret/webhook keys are encrypted at rest with **AES-256-GCM**.
4. For local development, copy `backend/config.example.php` to `backend/config.local.php` (gitignored).
5. In Stripe, point your webhook endpoint to `https://<your-domain>/api/v1/webhooks/stripe` and subscribe to `checkout.session.completed`.

## Roadmap

See [`docs/ROADMAP.md`](docs/ROADMAP.md) for the full milestone breakdown.
