# Bingo Studio

A multi-user custom bingo platform for in-person events—combining a web-based Library & Printable PDF Studio, stateless mobile player cards (`play`), a 2-screen Audience Display / Google Cast Web Receiver, and a native Android Caller companion app.

## License

Licensed under the **[PolyForm Shield License 1.0.0](LICENSE.md)** (`PolyForm-Shield-1.0.0`).
Anyone—including hobbyists, charities, and venues running their own events—may read, modify, and self-host this software with no warranty. Providing a competing product or paid service built around this software is prohibited.

## Architecture Overview

```text
bingo-studio/
├── LICENSE.md                # PolyForm Shield 1.0.0
├── docs/
│   ├── ROADMAP.md            # 7-milestone delivery checklist
│   ├── SCHEMA.md             # MySQL multi-tenant schema design
│   └── CAST-PROTOCOL.md      # Google Cast custom JSON namespace spec
├── backend/
│   ├── config.example.php    # Production / local secrets template
│   ├── migrations/           # Numbered InnoDB utf8mb4 SQL migrations
│   ├── src/                  # PHP 8.2 PDO backend classes
│   └── public/api/v1/        # Versioned REST API entrypoints
├── web/                      # Web Studio, Player Cards, Display & Cast Receiver
│   └── assets/curated/       # Bundled royalty-free starter pack images
└── android/                  # Native Android Caller App (Kotlin + Jetpack Compose + Google Cast)
```

## Built-in Starter Packs

Self-hosted instances include 6 starter catalog packs out of the box via `CatalogRepo::seedStarterPacks()`:
- **Classic 75-Ball Bingo**, **U.S. Presidents**, and **U.S. State Flags** (with bundled royalty-free images in `web/assets/curated/`)
- **World Geography**, **World Cities**, and **Comfort Food & Dinner Night** (text-only themed packs)

## Production Secrets Setup (Shared cPanel / HostMonster)

Database credentials and signing keys are **never** stored inside `public_html/` or committed to Git.

1. Create a folder **outside** your web root: `/home2/<user>/bingo-secrets/config.php` (`chmod 0600`).
2. Copy the structure from [`backend/config.example.php`](backend/config.example.php) and fill in your `localhost` MySQL credentials and a random 64-hex-character `app_secret`.
3. For local development, copy `backend/config.example.php` to `backend/config.local.php` (gitignored).

## Roadmap

See [`docs/ROADMAP.md`](docs/ROADMAP.md) for the full milestone breakdown.
