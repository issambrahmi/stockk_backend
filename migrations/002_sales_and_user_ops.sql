-- ============================================================
--  Migration 002 — POS sales (ventes), decimal stock, user on ops
--  Run ONCE on an EXISTING database:
--     mysql -u root -p stock_db < migrations/002_sales_and_user_ops.sql
--  (Fresh installs already have all of this via schema.sql.)
-- ============================================================

-- 1) Stock & purchase quantities support weight (kg) -> DECIMAL
ALTER TABLE products     MODIFY quantite DECIMAL(12,3) NOT NULL DEFAULT 0;
ALTER TABLE achat_items  MODIFY quantite DECIMAL(12,3) NOT NULL;

-- 2) Record which user performed a purchase
ALTER TABLE achats
  ADD COLUMN user_id INT UNSIGNED NULL AFTER fournisseur_id,
  ADD FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;

-- 3) Sales (ventes) — the POS ticket header
CREATE TABLE ventes (
  id         INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  numero     VARCHAR(50) NOT NULL UNIQUE,
  client_id  INT UNSIGNED NULL,
  user_id    INT UNSIGNED NULL,
  date_vente DATE NULL,
  total      DECIMAL(12,2) NOT NULL DEFAULT 0,   -- after remises
  remise     DECIMAL(12,2) NOT NULL DEFAULT 0,   -- total discount on the ticket
  paye       DECIMAL(12,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL,
  FOREIGN KEY (user_id)   REFERENCES users(id)   ON DELETE SET NULL
);

CREATE TABLE vente_items (
  id         INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  vente_id   INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  quantite   DECIMAL(12,3) NOT NULL,             -- unit count or weight (kg)
  prix_vente DECIMAL(12,2) NOT NULL,             -- sale price per unit/kg
  remise     DECIMAL(12,2) NOT NULL DEFAULT 0,   -- line discount (amount)
  prix_total DECIMAL(12,2) NOT NULL,             -- quantite*prix_vente - remise
  FOREIGN KEY (vente_id)   REFERENCES ventes(id)   ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id)
);

-- 4) Link the stubbed client_credits.vente_id back to ventes
ALTER TABLE client_credits
  ADD FOREIGN KEY (vente_id) REFERENCES ventes(id) ON DELETE SET NULL;
