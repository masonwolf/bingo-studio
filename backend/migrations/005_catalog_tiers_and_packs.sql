-- Milestone OS-2: Catalog Access Tiers, Pricing Columns & Auto-Seed Support
-- Strictly additive & backwards-compatible with main.

ALTER TABLE catalog_packs
  ADD COLUMN access_tier ENUM('draft', 'published', 'pro', 'licensed') NOT NULL DEFAULT 'draft' AFTER is_published,
  ADD COLUMN price_cents INT UNSIGNED NULL AFTER access_tier,
  ADD COLUMN pro_price_cents INT UNSIGNED NULL AFTER price_cents;

UPDATE catalog_packs
   SET access_tier = CASE WHEN is_published = 1 THEN 'published' ELSE 'draft' END
 WHERE access_tier = 'draft' AND is_published = 1;

INSERT INTO site_settings (setting_key, setting_value, is_secret)
VALUES ('schema_version', '5', 0)
ON DUPLICATE KEY UPDATE setting_value = '5';
