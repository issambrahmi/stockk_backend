-- ============================================================
--  Migration 005 — remove prix_2 and prix_3 from products
--  Run ONCE on an EXISTING database (fresh installs already
--  match via schema.sql):
--     mysql -u root -p stock_db < migrations/005_remove_prix_2_3.sql
-- ============================================================

ALTER TABLE products
  DROP COLUMN prix_2,
  DROP COLUMN prix_3;
