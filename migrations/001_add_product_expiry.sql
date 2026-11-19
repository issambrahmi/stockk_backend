-- ============================================================
--  Migration 001 — add expiry date to products
--  Run ONCE on an EXISTING database (fresh installs already
--  have this column via schema.sql):
--     mysql -u root -p stock_db < migrations/001_add_product_expiry.sql
-- ============================================================

ALTER TABLE products
  ADD COLUMN date_expiration DATE NULL AFTER image_url;
