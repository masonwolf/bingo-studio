# Ultimate Bingo Party — Project Roadmap

## Locked-In Product Decisions

- **License:** PolyForm Shield 1.0.0 (`LICENSE.md`)
- **Backend:** PHP 8.2 (PDO) + MySQL (`/api/v1/`)
- **Game Codes:** 3 uppercase unambiguous letters (`ABCDEFGHJKMNPQRSTUVWXYZ`, 12,167 concurrent rooms) with MySQL `UNIQUE` index and automatic expiration
- **Domain Model Separation:**
  - `catalog_packs` + `catalog_pack_items` — owner-curated content blueprints (no `has_free_space`, no template, no paper seeds)
  - `libraries` + `library_items` + `library_paper_seeds` — always owned by a single user; importing a catalog pack copies it into a user-owned library where the user selects `has_free_space` and card theme
- **Zero User-Upload Image Hosting:** Owner curates images for Shared Catalog packs; regular users use Text-Only Column Gradients or paste their own public `https://` image URLs (with automatic gradient fallback). Template image uploads are omitted in favor of curated built-in card themes plus text/color/spacing controls.
- **Mobile App:** Native Android First (Kotlin + Jetpack Compose + Google Cast SDK); staging URL in `debug`, dedicated brand domain constant in `release` before Play Store packaging.
- **Monetization (Future):** Free games remain 100% free; paid digital cards require a \$2.00 minimum per card and route via Stripe Connect Direct Charges with a platform `application_fee_amount` equal to the **greater of \$1.00 or 10% per card** (\$0.00 platform fee on the Owner's own games).

---

## Milestones

- [x] **Milestone 0 — Repo Bootstrap & Environment Setup**
  - Monorepo scaffold, `PolyForm Shield 1.0.0`, `.gitignore`, docs, `001_initial_schema.sql`, `Config.php`, `Database.php`, `health.php`, initial GitHub push
- [x] **Milestone 1 — MySQL Schema, Multi-User Auth & Owner Admin Panel**
  - User registration, login/logout (HttpOnly web sessions + hashed revocable Bearer tokens for Android), rate limiting, password change, global display settings API, `/admin` owner dashboard + audit log
- [x] **Milestone 2 — Multi-Tenant Web Studio v2 & Shared Catalog**
  - Catalog Pack publishing & user Import (choosing `has_free_space`), My Libraries CRUD, external HTTPS image URL previews with gradient fallback, streamlined Card Designer (5 built-in themes, zero template image uploads) + PDF generator, per-library paper seed tracking & invalidation warnings
- [x] **Milestone 3 — MySQL Game Sessions, Resume/End & Mobile Player Cards**
  - Transactional `issue_card` (`SELECT ... FOR UPDATE`), live `drawn_keys` persistence, cross-device Resume/End banners, New Code rollover, stateless `play` client, isolated v2 sync channel & legacy URL redirects
- [x] **Milestone 4 — Google Cast Custom Web Receiver (`web/cast-receiver/`)**
  - CAF Receiver SDK v3 on `urn:x-cast:com.custombingo.game`, TV overscan-safe 50/50 split display, rainbow flashboard, pre-game QR code, flashing BINGO/No Bingo overlay, 3 stage themes, live flashboard font scale, plus Chrome Web Cast Sender integration in Studio (`cast-sender.js`)
- [x] **Milestone 5 — Native Android Caller App (`android/`)**
  - Kotlin + Jetpack Compose + Material 3 + Google Cast SDK (`MediaRouteButton`, App ID `1FFED2B5` on `urn:x-cast:com.custombingo.game`), Sign In / Create Account (hard-coded backend URL via `BuildConfig`), Library Picker + Active Session Resume/End + Shared Catalog 1-tap import, Live Caller Console (collapsible Flashboard & Drawn History, wake-lock, haptics, native ZXing full-screen QR Sheet, live TV Theme & Flashboard Font Size sheet), Kotlin port of deterministic PRNG verified 100% bit-for-bit against JS golden fixtures (`BingoPrngParityTest`), compiled `app-debug.apk`
- [ ] **Milestone 6 — Starter Themes, Polish & Play Store Launch Prep**
  - 3–5 curated starter catalog packs & card themes, Terms of Service / Privacy Policy, HostMonster connection stress test, signed `.aab`
- [ ] **Milestone 7 (Future) — Monetization via Stripe Connect**
  - Direct Charges on organizer's Stripe account (\$2.00 minimum per paid card) + platform `application_fee_amount` equal to the greater of \$1.00 or 10% per card (\$0.00 for Owner's own games)
