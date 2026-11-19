import { asyncHandler } from '../../utils/asyncHandler';
import * as service from './product.service';
import { ApiError } from '../../utils/ApiError';

const parseId = (v: any) => { const n = Number(v); if (!n) throw new ApiError(400, 'Invalid id'); return n; };

export const list   = asyncHandler(async (req, res) => res.json({ success: true, ...(await service.listProducts(req.query)) }));
export const stats  = asyncHandler(async (_req, res) => res.json({ success: true, data: await service.getStats() }));
export const getOne = asyncHandler(async (req, res) => res.json({ success: true, data: await service.getProductById(parseId(req.params.id)) }));
export const create = asyncHandler(async (req, res) => res.status(201).json({ success: true, data: await service.createProduct(req.body) }));
export const update = asyncHandler(async (req, res) => res.json({ success: true, data: await service.updateProduct(parseId(req.params.id), req.body) }));
export const remove = asyncHandler(async (req, res) => { await service.deleteProduct(parseId(req.params.id)); res.json({ success: true, message: 'Product deleted' }); });

// --- POS helpers: favorites + barcode scan ---
export const listFavorites  = asyncHandler(async (_req, res) => res.json({ success: true, ...(await service.listFavorites()) }));
export const getByBarcode   = asyncHandler(async (req, res) => res.json({ success: true, data: await service.getProductByBarcode(String(req.params.code)) }));
export const addFavorite    = asyncHandler(async (req, res) => res.json({ success: true, data: await service.setFavorite(parseId(req.params.id), true) }));
export const removeFavorite = asyncHandler(async (req, res) => res.json({ success: true, data: await service.setFavorite(parseId(req.params.id), false) }));
