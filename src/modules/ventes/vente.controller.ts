import { asyncHandler } from '../../utils/asyncHandler';
import * as service from './vente.service';
import { ApiError } from '../../utils/ApiError';

const parseId = (v: any) => { const n = Number(v); if (!n) throw new ApiError(400, 'Invalid id'); return n; };

export const create = asyncHandler(async (req, res) => res.status(201).json({ success: true, data: await service.createVente(req.body) }));
export const list    = asyncHandler(async (req, res) => res.json({ success: true, ...(await service.listVentes(req.query)) }));
export const summary = asyncHandler(async (req, res) => res.json({ success: true, data: await service.getSalesSummary(req.query) }));
export const getOne = asyncHandler(async (req, res) => res.json({ success: true, data: await service.getVenteById(parseId(req.params.id)) }));
export const remove = asyncHandler(async (req, res) => { await service.deleteVente(parseId(req.params.id)); res.json({ success: true, message: 'Vente deleted' }); });
