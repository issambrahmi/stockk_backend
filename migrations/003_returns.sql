-- ============================================================
--  Migration 003 — returns (retours)
--  Standalone returns: pick product(s) + qty, cash refund, restock.
--  Run ONCE on an EXISTING database:
--     mysql -u root -p stock_db < migrations/003_returns.sql
-- ============================================================

CREATE TABLE retours (
  id          INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  numero      VARCHAR(50) NOT NULL UNIQUE,
  client_id   INT UNSIGNED NULL,          -- optional, just for record
  user_id     INT UNSIGNED NULL,          -- who handled the return
  date_retour DATE NULL,
  total       DECIMAL(12,2) NOT NULL DEFAULT 0,  -- cash refunded
  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL,
  FOREIGN KEY (user_id)   REFERENCES users(id)   ON DELETE SET NULL
);

CREATE TABLE retour_items (
  id         INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  retour_id  INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  quantite   DECIMAL(12,3) NOT NULL,       -- units or weight (kg)
  prix_vente DECIMAL(12,2) NOT NULL,       -- refund price per unit/kg
  prix_total DECIMAL(12,2) NOT NULL,       -- quantite * prix_vente
  FOREIGN KEY (retour_id)  REFERENCES retours(id)  ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id)
);
