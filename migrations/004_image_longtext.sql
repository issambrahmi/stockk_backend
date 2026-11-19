-- Allow inline (base64 data URL) images for products, users, clients and suppliers.
-- Run this once on an existing database.
ALTER TABLE products     MODIFY COLUMN image_url LONGTEXT NULL;
ALTER TABLE users        MODIFY COLUMN image_url LONGTEXT NULL;
ALTER TABLE clients      MODIFY COLUMN image_url LONGTEXT NULL;
ALTER TABLE fournisseurs MODIFY COLUMN image_url LONGTEXT NULL;
