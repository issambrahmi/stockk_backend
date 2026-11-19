import { env } from '../config/env';
import { ApiError } from './ApiError';

/** One line item as extracted from the bill text. */
export interface BillProduct {
  product: string;
  qnt: string;
  unite_price: string;
}

/** Full structured result Gemini returns for a bill. */
export interface BillExtraction {
  fournisseur: string | null;
  numero: string | null;
  date: string | null; // YYYY-MM-DD or null
  products: BillProduct[];
}

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

// Force Gemini to answer with exactly this JSON shape (no markdown, no prose).
const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    fournisseur: { type: 'string', nullable: true },
    numero: { type: 'string', nullable: true },
    date: { type: 'string', nullable: true },
    products: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          product: { type: 'string' },
          qnt: { type: 'string' },
          unite_price: { type: 'string' },
        },
        required: ['product', 'qnt', 'unite_price'],
      },
    },
  },
  required: ['products'],
};

const SYSTEM_PROMPT = `You are a data-extraction engine for supplier bills / invoices (factures fournisseur).
You will be given either the raw bill text, or a photo of the bill — read whichever is
provided and extract line items and header info from it.

Rules:
- Keep product names exactly as written on the bill (same language: French, Arabic, or English).
- "qnt" = quantity for that line. "unite_price" = the UNIT purchase price (price for one unit), not the line total.
- Output "qnt" and "unite_price" as plain number strings: no currency symbols, no thousands separators, use "." for decimals.
- "fournisseur" = supplier/company name if present on the bill, else null.
- "numero" = the bill number / invoice number / n° / facture number if present, else null.
- "date" = the bill date as YYYY-MM-DD if you can determine it, else null.
- Ignore totals, taxes (TVA), discounts and non-product rows. Only real products go in "products".
- If the text contains no products, return an empty "products" array.`;

/**
 * Send raw bill text to Gemini and get back the structured extraction.
 * Uses the native Generative Language endpoint with the x-goog-api-key header,
 * which works for both AIza and the newer AQ. auth keys.
 */
export async function extractBillData(text: string): Promise<BillExtraction> {
  if (!text || !text.trim()) {
    throw new ApiError(400, 'bill text is required');
  }
  return callGemini([{ text }]);
}

/**
 * Send a photo of the bill straight to Gemini (multimodal) — no local OCR.
 * `imageBase64` is the raw base64 payload (no "data:...;base64," prefix).
 */
export async function extractBillDataFromImage(
  imageBase64: string,
  mimeType = 'image/jpeg',
): Promise<BillExtraction> {
  if (!imageBase64 || !imageBase64.trim()) {
    throw new ApiError(400, 'bill image is required');
  }
  return callGemini([
    { text: 'Here is a photo of a supplier bill / invoice. Read it and extract the data.' },
    { inlineData: { mimeType, data: imageBase64 } },
  ]);
}

async function callGemini(parts: any[]): Promise<BillExtraction> {
  if (!env.gemini.apiKey) {
    throw new ApiError(500, 'GEMINI_API_KEY is not configured on the server');
  }

  const url = `${ENDPOINT}/${env.gemini.model}:generateContent`;

  const body = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: RESPONSE_SCHEMA,
      temperature: 0,
    },
  };

  let resp: Response;
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': env.gemini.apiKey,
      },
      body: JSON.stringify(body),
    });
  } catch (e: any) {
    throw new ApiError(502, `Could not reach Gemini API: ${e?.message || 'network error'}`);
  }

  if (!resp.ok) {
    const detail = await resp.text().catch(() => '');
    throw new ApiError(
      resp.status === 429 ? 429 : 502,
      `Gemini API error (${resp.status}): ${detail.slice(0, 500)}`,
    );
  }

  const data: any = await resp.json().catch(() => null);

  // Surface prompt/safety blocks with a clear message
  const blockReason = data?.promptFeedback?.blockReason;
  if (blockReason) {
    throw new ApiError(502, `Gemini blocked the request: ${blockReason}`);
  }

  const raw: string | undefined = data?.candidates?.[0]?.content?.parts
    ?.map((p: any) => p?.text || '')
    .join('')
    .trim();

  if (!raw) {
    throw new ApiError(502, 'Gemini returned an empty response');
  }

  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    // Fallback: pull the JSON object out if the model wrapped it in anything
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) throw new ApiError(502, 'Gemini did not return valid JSON');
    parsed = JSON.parse(match[0]);
  }

  const products: BillProduct[] = Array.isArray(parsed?.products)
    ? parsed.products
        .filter((p: any) => p && p.product)
        .map((p: any) => ({
          product: String(p.product).trim(),
          qnt: p.qnt != null ? String(p.qnt).trim() : '',
          unite_price: p.unite_price != null ? String(p.unite_price).trim() : '',
        }))
    : [];

  return {
    fournisseur: parsed?.fournisseur ? String(parsed.fournisseur).trim() : null,
    numero: parsed?.numero ? String(parsed.numero).trim() : null,
    date: parsed?.date ? String(parsed.date).trim() : null,
    products,
  };
}
