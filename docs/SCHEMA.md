# MySQL Database Schema

Target engine: **MySQL 8.0+ / MariaDB 10.6+**, `InnoDB`, `utf8mb4_unicode_ci`.
Canonical migration: [`backend/migrations/001_initial_schema.sql`](../backend/migrations/001_initial_schema.sql).

## Domain Separation

1. **Shared Catalog (`catalog_packs`, `catalog_pack_items`)**
   - Managed exclusively by `role = 'owner'`.
   - Holds reusable themed bingo item pools (e.g., *World Cities*, *CA IOOF Lodges*) without `has_free_space`, card layout templates, or paper seeds.
2. **Playable & Printable User Libraries (`libraries`, `library_items`, `library_paper_seeds`)**
   - Every row in `libraries` belongs strictly to one `owner_user_id`.
   - Importing a catalog pack snapshots its items into a new `libraries` row with `source_pack_id` set and the user's chosen `has_free_space` (`1` = 24 labels + FREE center; `0` = 25 labels).
   - Updating a catalog pack later never mutates or invalidates cards previously printed by users.
   - Toggling `has_free_space` or modifying `library_items` invalidates only that library's `library_paper_seeds`.
3. **Live Game Sessions (`game_sessions`, `session_issued_seeds`)**
   - 3-letter uppercase unambiguous `code` (`UNIQUE`), scoped to `host_user_id` and `library_id`.
   - Stores live `drawn_keys_json` so callers can resume active rounds across desktop web and Android.
   - `issue_card` runs inside a MySQL transaction with `SELECT ... FOR UPDATE` on `game_sessions` to prevent duplicate seeds or post-start race conditions when dozens of players scan a QR code simultaneously.
4. **Accounts, Tokens & Owner Audit (`users`, `user_api_tokens`, `password_resets`, `admin_audit_log`)**
   - Single `users` table with `role` (`'user' | 'owner'`) and `status` (`'active' | 'suspended'`).
   - `users` includes future-ready `stripe_account_id` and `stripe_onboarding_complete` columns for Milestone 7.
   - Mobile clients authenticate via SHA-256 hashed Bearer tokens in `user_api_tokens` (revocable per device).
