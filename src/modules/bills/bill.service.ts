import { pool } from '../../config/db';
import { RowDataPacket } from 'mysql2';
import { ApiError } from '../../utils/ApiError';
import { extractBillData, extractBillDataFromImage } from '../../utils/gemini';
import { findBestMatch, similarity } from '../../utils/similarity';
import { createAchat } from '../achats/achat.service';

const MATCH_THRESHOLD = 0.8; // "80% looks like one of my products"

/* ------------------------------------------------------------------ */
/* PHASE 1 — parse the bill (image or text) and match against stock    */
/* ------------------------------------------------------------------ */

export interface ParseBillInput {
  text?: string;
  /** Raw base64 (no "data:...;base64," prefix) or a full data URL. */
  image?: string;
  mimeType?: string;
}

export async function parseBill(input: ParseBillInput | string) {
  // Backward compatible: parseBill("some text") still works.
  const { text, image, mimeType } = typeof input === 'string' ? { text: input, image: undefined, mimeType: undefined } : (input ?? {});

  let extraction;
  if (image && image.trim()) {
    const match = /^data:([^;]+);base64,(.*)$/s.exec(image.trim());
    const base64 = match ? match[2] : image.trim();
    const mt = match ? match[1] : (mimeType || 'image/jpeg');
    extraction = await extractBillDataFromImage(base64, mt);
  } else {
    extraction = await extractBillData(text || '');
  }

  // 2) load current stock once, match in memory
  const [stock] = await pool.query<RowDataPacket[]>(
    `SELECT id, designation, quantite, prix_achat, prix_vente, date_expiration
     FROM products`
  );
  const candidates = stock.map((p: any) => ({ id: p.id, designation: p.designation, ...p }));

  const matched: any[] = [];
  const newProducts: any[] = [];

  for (const line of extraction.products) {
    const { match, score } = findBestMatch(line.product, candidates as any, MATCH_THRESHOLD);
    if (match) {
      matched.push({
        product_id: match.id,
        designation: match.designation,          // the STOCK product name
        bill_product: line.product,              // the raw name on the bill
        similarity: Number(score.toFixed(3)),
        // current values in stock (so the frontend can prefill)
        current_quantite: match.quantite,
        current_prix_achat: match.prix_achat,
        current_prix_vente: match.prix_vente,
        current_date_expiration: match.date_expiration,
        // values coming from the bill
        qnt: line.qnt,
        unite_price: line.unite_price,
      });
    } else {
      newProducts.push({
        designation: line.product,               // pre-filled for the create form
        product: line.product,
        qnt: line.qnt,
        unite_price: line.unite_price,
        best_score: Number(score.toFixed(3)),    // best near-miss, for info
      });
    }
  }

  // 3) try to match the fournisseur name to an existing supplier
  let fournisseur_match: { id: number; nom: string } | null = null;
  if (extraction.fournisseur) {
    const [fs] = await pool.query<RowDataPacket[]>('SELECT id, nom FROM fournisseurs');
    let best: any = null;
    let bestScore = 0;
    for (const f of fs as any[]) {
      const s = similarity(extraction.fournisseur, f.nom);
      if (s > bestScore) { bestScore = s; best = f; }
    }
    if (best && bestScore >= MATCH_THRESHOLD) {
      fournisseur_match = { id: best.id, nom: best.nom };
    }
  }

  return {
    fournisseur: extraction.fournisseur,
    fournisseur_id: fournisseur_match?.id ?? null,
    fournisseur_match,
    numero: extraction.numero,
    date: extraction.date,
    matched,
    new: newProducts,
  };
}

/* ------------------------------------------------------------------ */
/* PHASE 2 — save the user-reviewed bill as an achat (restock)         */
/* ------------------------------------------------------------------ */

interface SaveExistingLine {
  product_id: number;
  quantite: number | string;
  prix_achat: number | string;
  prix_vente?: number | string | null;
  date_expiration?: string | null;
}

interface SaveNewLine {
  designation: string;
  quantite: number | string;
  prix_achat: number | string;
  prix_vente?: number | string | null;
  barcodes?: string[];
  date_expiration?: string | null;
}

export interface SaveBillBody {
  numero?: string;
  fournisseur_id?: number | null;
  user_id?: number | null;
  date_achat?: string | null;      // bill date
  paye?: number;                   // amount paid; defaults to full total
  existing?: SaveExistingLine[];
  new?: SaveNewLine[];
}

export async function saveBill(b: SaveBillBody) {
  const existing = Array.isArray(b.existing) ? b.existing : [];
  const created = Array.isArray(b.new) ? b.new : [];

  if (existing.length === 0 && created.length === 0) {
    throw new ApiError(400, 'nothing to save: provide at least one product');
  }

  // Build the achat item lines (createAchat handles insert + restock + credit)
  const items = [
    ...existing.map((e) => ({
      product_id: Number(e.product_id),
      quantite: Number(e.quantite),
      prix_achat: Number(e.prix_achat),
      prix_vente: e.prix_vente ?? null,
      date_expiration: e.date_expiration ?? null,
    })),
    ...created.map((n) => ({
      designation: n.designation,
      quantite: Number(n.quantite),
      prix_achat: Number(n.prix_achat),
      prix_vente: n.prix_vente ?? null,
      barcodes: Array.isArray(n.barcodes) ? n.barcodes : [],
      date_expiration: n.date_expiration ?? null,
    })),
  ];

  // Default: treat the bill as fully paid so no supplier credit is created
  // unless the caller explicitly passes a smaller `paye`.
  const total = items.reduce(
    (sum, it) => sum + (Number(it.quantite) || 0) * (Number(it.prix_achat) || 0),
    0
  );
  const paye = b.paye !== undefined && b.paye !== null ? Number(b.paye) : total;

  return createAchat({
    numero: b.numero && String(b.numero).trim() ? b.numero : `FACT-${Date.now()}`,
    fournisseur_id: b.fournisseur_id ?? null,
    user_id: b.user_id ?? null,
    date_achat: b.date_achat ?? null,
    paye,
    items,
  });
}
