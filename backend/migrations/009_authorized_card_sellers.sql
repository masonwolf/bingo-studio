-- Migration 009: Authorized Card Sellers (open-source core, independent of Free/Pro tiers)
ALTER TABLE users
  ADD COLUMN can_sell_cards TINYINT(1) NOT NULL DEFAULT 0 AFTER max_libraries;
