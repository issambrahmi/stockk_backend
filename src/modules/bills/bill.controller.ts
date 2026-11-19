import { asyncHandler } from '../../utils/asyncHandler';
import * as service from './bill.service';

// POST /api/bills/parse — { image, mimeType? } (preferred) or { text } -> extracted + matched products
export const parse = asyncHandler(async (req, res) => {
  const { text, image, mimeType } = req.body ?? {};
  res.json({ success: true, data: await service.parseBill({ text, image, mimeType }) });
});

// POST /api/bills/save   — reviewed products -> creates an achat (restock)
export const save = asyncHandler(async (req, res) => {
  res.status(201).json({ success: true, data: await service.saveBill(req.body) });
});
