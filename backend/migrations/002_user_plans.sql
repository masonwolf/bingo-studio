-- Bingo Studio — Migration 002: Free vs. One-Time Lifetime Pro Plans
-- Free: Ad-supported in Web Studio (zero ads in Player View / Cast TV / Android),
--       no paper card PDF generation, no paid digital cards.
-- Pro:  One-time lifetime license — zero ads, unlimited paper card PDFs (0% fee),
--       digital card sales ($1.00 min; $0 fee up to $4.99; 10% platform fee at $5.00+).

ALTER TABLE users
    ADD COLUMN plan ENUM('free', 'pro') NOT NULL DEFAULT 'free' AFTER role,
    ADD COLUMN plan_purchased_at DATETIME NULL AFTER plan,
    ADD COLUMN stripe_customer_id VARCHAR(64) NULL AFTER stripe_onboarding_complete;

UPDATE users SET plan = 'pro' WHERE role = 'owner';
