-- ============================================================
--  Stock Management — Database Schema
--  Run once:  mysql -u root -p stock_db < schema.sql
-- ============================================================

-- ---------- Categories ----------
CREATE TABLE categories (
  id         INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  name       VARCHAR(100) NOT NULL UNIQUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- ---------- Products ----------
CREATE TABLE products (
  id              INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  designation     VARCHAR(255) NOT NULL,
  category_id     INT UNSIGNED NULL,
  quantite        DECIMAL(12,3) NOT NULL DEFAULT 0,   -- units or weight (kg)
  prix_achat      DECIMAL(12,2) NOT NULL DEFAULT 0,
  prix_vente      DECIMAL(12,2) NOT NULL DEFAULT 0,

  -- optional price tiers
  prix_gros       DECIMAL(12,2) NULL,
  prix_semi_gros  DECIMAL(12,2) NULL,

  -- box (carton) — optional
  box_qty         INT NULL,
  box_price       DECIMAL(12,2) NULL,

  qnt_alerte      INT NOT NULL DEFAULT 0,
  is_favorite     BOOLEAN NOT NULL DEFAULT 0,
  image_url       LONGTEXT NULL,
  date_expiration DATE NULL,
  created_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at      TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
);

-- ---------- Product barcodes (1..many) ----------
CREATE TABLE product_barcodes (
  id         INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  product_id INT UNSIGNED NOT NULL,
  barcode    VARCHAR(100) NOT NULL UNIQUE,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
);

-- ---------- Users ----------
CREATE TABLE users (
  id         INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  nom        VARCHAR(150) NOT NULL,
  username   VARCHAR(100) NOT NULL UNIQUE,
  password   VARCHAR(255) NOT NULL,
  email      VARCHAR(150) NULL,
  telephone  VARCHAR(30)  NULL,
  adresse    VARCHAR(255) NULL,
  role       ENUM('admin','gerant','vendeur','vendeur_plus') NOT NULL DEFAULT 'vendeur',
  salaire    DECIMAL(12,2) NOT NULL DEFAULT 0,
  image_url  LONGTEXT NULL,
  is_active  BOOLEAN NOT NULL DEFAULT 1,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE user_credits (
  id         INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  user_id    INT UNSIGNED NOT NULL,
  type       ENUM('credit','versement') NOT NULL,
  montant    DECIMAL(12,2) NOT NULL,
  note       VARCHAR(255) NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- ---------- Clients ----------
CREATE TABLE clients (
  id         INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  nom        VARCHAR(150) NOT NULL,
  telephone  VARCHAR(30)  NULL,
  email      VARCHAR(150) NULL,
  adresse    VARCHAR(255) NULL,
  image_url  LONGTEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE client_credits (
  id         INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  client_id  INT UNSIGNED NOT NULL,
  type       ENUM('credit','versement') NOT NULL,
  montant    DECIMAL(12,2) NOT NULL,
  note       VARCHAR(255) NULL,
  vente_id   INT UNSIGNED NULL,               -- filled by POS later
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE
);

-- ---------- Fournisseurs ----------
CREATE TABLE fournisseurs (
  id         INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  nom        VARCHAR(150) NOT NULL,
  telephone  VARCHAR(30)  NULL,
  email      VARCHAR(150) NULL,
  adresse    VARCHAR(255) NULL,
  image_url  LONGTEXT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

CREATE TABLE fournisseur_credits (
  id             INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  fournisseur_id INT UNSIGNED NOT NULL,
  type           ENUM('credit','versement') NOT NULL,
  montant        DECIMAL(12,2) NOT NULL,
  note           VARCHAR(255) NULL,
  achat_id       INT UNSIGNED NULL,           -- filled by Achats
  created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (fournisseur_id) REFERENCES fournisseurs(id) ON DELETE CASCADE
);

-- ---------- Achats ----------
CREATE TABLE achats (
  id             INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  numero         VARCHAR(50) NOT NULL UNIQUE,
  fournisseur_id INT UNSIGNED NULL,
  user_id        INT UNSIGNED NULL,
  date_achat     DATE NULL,
  total          DECIMAL(12,2) NOT NULL DEFAULT 0,
  paye           DECIMAL(12,2) NOT NULL DEFAULT 0,
  created_at     TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (fournisseur_id) REFERENCES fournisseurs(id) ON DELETE SET NULL,
  FOREIGN KEY (user_id)        REFERENCES users(id)        ON DELETE SET NULL
);

CREATE TABLE achat_items (
  id           INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  achat_id     INT UNSIGNED NOT NULL,
  product_id   INT UNSIGNED NOT NULL,
  quantite     DECIMAL(12,3) NOT NULL,
  prix_achat   DECIMAL(12,2) NOT NULL,
  prix_vente   DECIMAL(12,2) NULL,
  prix_total   DECIMAL(12,2) NOT NULL,
  FOREIGN KEY (achat_id) REFERENCES achats(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id)
);

-- link fournisseur_credits back to the achat that created it
ALTER TABLE fournisseur_credits
  ADD FOREIGN KEY (achat_id) REFERENCES achats(id) ON DELETE SET NULL;

-- ---------- Ventes (POS sales) ----------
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

-- link client_credits back to the vente that created it
ALTER TABLE client_credits
  ADD FOREIGN KEY (vente_id) REFERENCES ventes(id) ON DELETE SET NULL;

-- ---------- Retours (returns) ----------
CREATE TABLE retours (
  id          INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  numero      VARCHAR(50) NOT NULL UNIQUE,
  client_id   INT UNSIGNED NULL,
  user_id     INT UNSIGNED NULL,
  date_retour DATE NULL,
  total       DECIMAL(12,2) NOT NULL DEFAULT 0,   -- cash refunded
  created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL,
  FOREIGN KEY (user_id)   REFERENCES users(id)   ON DELETE SET NULL
);

CREATE TABLE retour_items (
  id         INT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  retour_id  INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  quantite   DECIMAL(12,3) NOT NULL,
  prix_vente DECIMAL(12,2) NOT NULL,
  prix_total DECIMAL(12,2) NOT NULL,
  FOREIGN KEY (retour_id)  REFERENCES retours(id)  ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id)
);
