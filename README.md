# Stock Management API

REST API (Node.js + Express + TypeScript + mysql2) for an offline Electron stock-management app.

## Pages covered so far
- **Auth** — login (offline, no JWT)
- **Products** — inventory, stats cards, barcodes, price tiers, box, favorites
- **Users** — CRUD + credit/versement history
- **Clients** — CRUD + credit/versement history
- **Fournisseurs** — CRUD + credit/versement history
- **Achats + Journal Des Achats** — create purchase (restock + supplier credit), list/view/delete

> POS (ventes) is **not yet built** — coming next.

## Setup

```bash
# 1. install deps
npm install

# 2. create the database
mysql -u root -p -e "CREATE DATABASE stock_db CHARACTER SET utf8mb4;"

# 3. create the tables
mysql -u root -p stock_db < schema.sql

# 4. copy env and adjust DB credentials
cp .env.example .env

# 5. seed the default admin (username: admin / password: admin)
npm run seed

# 6. run in dev
npm run dev
```

Build for production: `npm run build` then `npm start`.

## Response shape
Every response is `{ success, data }`, lists are `{ success, data: [...] }`,
credit endpoints are `{ success, summary, data }`, errors are `{ success:false, message }`.

## Endpoints

### Auth
```
POST   /api/auth/login                 { username, password } -> user (no password)
```

### Products
```
GET    /api/products                   ?search=&category=&status=faible|moyene|eleve&sort=price|designation|quantite|created_at&order=asc|desc
GET    /api/products/stats
GET    /api/products/:id
POST   /api/products
PUT    /api/products/:id
DELETE /api/products/:id
```

### Users
```
GET    /api/users                      ?search=&role=&sort=credit_total|reste|created_at&order=asc|desc
GET    /api/users/stats
POST   /api/users
PUT    /api/users/:id
DELETE /api/users/:id
GET    /api/users/:id/credits
POST   /api/users/:id/credits          { type:'credit'|'versement', montant, note? }
DELETE /api/users/:id/credits/:creditId
```

### Clients  (same shape for /api/fournisseurs)
```
GET    /api/clients                    ?search=&sort=credit_total|reste|created_at&order=asc|desc
GET    /api/clients/stats
POST   /api/clients
PUT    /api/clients/:id
DELETE /api/clients/:id
GET    /api/clients/:id/credits
POST   /api/clients/:id/credits        { type:'credit'|'versement', montant, note? }
DELETE /api/clients/:id/credits/:creditId
```

### Achats + Journal Des Achats
```
POST   /api/achats                     create purchase (restock + supplier credit if underpaid)
GET    /api/achats                     ?search=&fournisseur=&date_from=&date_to=&order=asc|desc
GET    /api/achats/:id                 full bon with line items
DELETE /api/achats/:id                 cancel: reverse stock + reverse credit
```

#### POST /api/achats body
```json
{
  "numero": "Z2EPLJ46",
  "fournisseur_id": 3,
  "date_achat": "2026-08-04",
  "paye": 5000,
  "items": [
    { "product_id": 1, "quantite": 10, "prix_achat": 130, "prix_vente": 150 },
    { "designation": "New product", "barcodes": ["999"], "quantite": 5, "prix_achat": 200, "prix_vente": 250 }
  ]
}
```
- `total` is computed server-side (sum of quantite x prix_achat).
- If `paye < total`, the remainder becomes a `credit` for the fournisseur (fournisseur_id required).
- Lines with no `product_id` create a new product.

### Bills / Factures (Gemini import)
Two-step flow: **parse** a raw bill text with Gemini + match against stock, then **save**
the user-reviewed result as an achat (restock).

```
POST   /api/bills/parse                extract + match products from bill text
POST   /api/bills/save                 save reviewed products as an achat (restock)
```

Requires two env vars (see `.env.example`):
```
GEMINI_API_KEY=...        # AIza... or the newer AQ.Ab... auth key both work
GEMINI_MODEL=gemini-2.5-flash
```

#### POST /api/bills/parse body
```json
{ "text": "raw bill / facture text pasted from the frontend" }
```
Response:
```json
{
  "success": true,
  "data": {
    "fournisseur": "SARL Distrib",
    "fournisseur_id": 3,
    "fournisseur_match": { "id": 3, "nom": "SARL Distrib" },
    "numero": "F-2026-114",
    "date": "2026-08-10",
    "matched": [
      {
        "product_id": 1,
        "designation": "Coca Cola 1.5L",
        "bill_product": "coca cola",
        "similarity": 0.9,
        "current_quantite": 40,
        "current_prix_achat": 120,
        "current_prix_vente": 150,
        "current_date_expiration": null,
        "qnt": "20",
        "unite_price": "120"
      }
    ],
    "new": [
      { "designation": "Yaourt Danone", "product": "Yaourt Danone", "qnt": "12", "unite_price": "45", "best_score": 0.06 }
    ]
  }
}
```
- A product matches an existing one when its name is identical, contained, or **>= 80%** similar
  (accent/case/punctuation-insensitive, works for French & Arabic). Tune the threshold via
  `MATCH_THRESHOLD` in `bill.service.ts`.
- `unite_price` from the bill is the **purchase** price (`prix_achat`).

#### POST /api/bills/save body
The frontend sends back the reviewed lists (user may have edited anything):
```json
{
  "numero": "F-2026-114",
  "fournisseur_id": 3,
  "date_achat": "2026-08-10",
  "paye": 0,
  "existing": [
    { "product_id": 1, "quantite": 20, "prix_achat": 120, "prix_vente": 150, "date_expiration": "2027-01-01" }
  ],
  "new": [
    { "designation": "Yaourt Danone", "quantite": 12, "prix_achat": 45, "prix_vente": 60, "barcodes": ["611..."], "date_expiration": "2026-09-01" }
  ]
}
```
- Internally builds an **achat** (reuses all purchase logic): existing products are **restocked**
  (`quantite += qnt`), new products are created, prices updated, and delete-reversal still works.
- `numero` is optional — a `FACT-<timestamp>` is generated if omitted.
- `paye` is optional — defaults to the full total (no supplier credit). If you pass a smaller
  `paye`, the remainder becomes a fournisseur credit and `fournisseur_id` is required.
- `date_expiration` is optional per line.

## Notes
- Credit ledger logic: `credit` = money owed, `versement` = payment made. `reste = credit - versement`, all computed live from the ledger.
- Product `status` is derived from `quantite` vs `qnt_alerte` (<=alerte: faible, <=alerte*3: moyene, else eleve).
- Bill import (`/api/bills`) reuses the achats engine, so imported bills appear in the Journal Des Achats and can be reversed by deleting the achat.

## Statistiques (dashboard)
One endpoint feeds the whole analytics page.
```
GET /api/stats?period=semaine&date=2026-08-23
```
- `period`: `jour` | `semaine` | `mois` | `annee` (default `semaine`). `date` optional (defaults to today); the period is built around it. The week starts **Saturday** (Sam→Ven).
- Response `data` contains: `kpis` (each `{ value, delta_pct }` vs the previous period — CA, bénéfice net, marge %, tickets, panier moyen, articles vendus), `timeseries` (`[{ label, ca, benefice, tickets }]` per bucket — powers both "Revenus & bénéfices" and "Volume de ventes"), `ventes_par_utilisateur` (`total_tickets` + per-seller tickets/percent/ca/benefice), `meilleures_ventes` (`par_quantite` and `par_benefice`, 10 each — the two toggles), `categories` (CA share with `percent`), `alertes_stock` (products at/under `qnt_alerte` with `percent`), and `top_clients` (ranged CA/tickets + all-time `solde` crédit; walk-in sales roll up as "Client de passage").
- Bénéfice is `(vente_items.prix_vente − products.prix_achat) × quantite − remise` (the line discount reduces profit). Returns reverse it. `kpis`, `timeseries` and `ventes_par_utilisateur` are **net of returns**; `meilleures_ventes` and `categories` are gross sales. `retours` per user is the real count.

## Retours (returns)
Standalone returns — pick product(s) + qty, cash refund, always restock.
```
GET    /api/retours                    list (filters: search, client, user, date_from, date_to, order)
POST   /api/retours                    create a return (adds stock back, refunds cash)
GET    /api/retours/:id                return + line items
DELETE /api/retours/:id                delete (removes the restocked qty again)
```
Create body:
```json
{
  "user_id": 1,
  "client_id": 4,
  "items": [
    { "product_id": 1, "quantite": 2, "prix_vente": 140 },
    { "product_id": 7, "quantite": 0.5 }
  ]
}
```
- `prix_vente` optional per line (defaults to the product's current price); refund total = Σ `quantite × prix_vente`.
- Returned quantities are added back to stock. `user_id` records who handled it. `client_id` is optional (record only — the refund is cash, not client credit).
- In the dashboard, a return reverses the booked profit and reduces net CA for its period.

## Migrations
Fresh installs get everything from `schema.sql`. For an **existing** database, apply new migrations:
```bash
mysql -u root -p stock_db < migrations/001_add_product_expiry.sql   # adds products.date_expiration
mysql -u root -p stock_db < migrations/002_sales_and_user_ops.sql   # ventes tables, DECIMAL stock, user_id on ops
mysql -u root -p stock_db < migrations/003_returns.sql             # retours (returns) tables
```

## Ventes (POS sales)
```
GET    /api/ventes                     list sales (filters: search, client, user, date_from, date_to, order)
POST   /api/ventes                     create a sale (decrements stock)
GET    /api/ventes/:id                 sale + line items
DELETE /api/ventes/:id                 delete (restores stock + reverses client credit)
```
Create body:
```json
{
  "numero": "V-1001",
  "client_id": 4,
  "user_id": 2,
  "date_vente": "2026-08-19",
  "paye": 500,
  "remise": 0,
  "items": [
    { "product_id": 1, "quantite": 3,    "prix_vente": 140, "remise": 10 },
    { "product_id": 7, "quantite": 1.75, "prix_vente": 400 }
  ]
}
```
- `quantite` may be a **weight** (e.g. `1.75` kg) — stock is `DECIMAL(12,3)`.
- `prix_vente` is optional per line; it defaults to the product's current selling price.
- `remise` is a per-line discount **amount** (default 0). Line total = `quantite × prix_vente − remise`.
  An optional ticket-level `remise` subtracts from the grand total.
- `user_id` records who made the sale (sent by the frontend — there's no server session).
- If `paye` < total, the remainder becomes a **client credit** and `client_id` is required.
- Overselling is blocked (returns 400 with the available quantity).

## Products — POS helpers
```
GET    /api/products?search=coca       search by name OR barcode (already existed)
GET    /api/products?favorite=1        only favorites
GET    /api/products/favorites         only favorites (dedicated)
GET    /api/products/barcode/:code     exact barcode → single product (for scanners)
POST   /api/products/:id/favorite      add to favorites
DELETE /api/products/:id/favorite      remove from favorites
```

## Achats — user tracking
`POST /api/achats` (and `POST /api/bills/save`) now accept an optional `user_id`.
`GET /api/achats` and `/api/achats/:id` return `user_id` + `user_nom`. Filter with `?user=<id>`.
