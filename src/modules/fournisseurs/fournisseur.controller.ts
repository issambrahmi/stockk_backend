import { asyncHandler } from '../../utils/asyncHandler';
import * as service from './fournisseur.service';
import { ApiError } from '../../utils/ApiError';

const parseId = (v: any) => { const n = Number(v); if (!n) throw new ApiError(400, 'Invalid id'); return n; };

export const list    = asyncHandler(async (req, res) => res.json({ success: true, ...(await service.listFournisseurs(req.query)) }));
export const stats   = asyncHandler(async (_req, res) => res.json({ success: true, data: await service.getStats() }));
export const create  = asyncHandler(async (req, res) => res.status(201).json({ success: true, data: await service.createFournisseur(req.body) }));
export const update  = asyncHandler(async (req, res) => res.json({ success: true, data: await service.updateFournisseur(parseId(req.params.id), req.body) }));
export const remove  = asyncHandler(async (req, res) => { await service.deleteFournisseur(parseId(req.params.id)); res.json({ success: true, message: 'Fournisseur deleted' }); });

export const listCredits  = asyncHandler(async (req, res) => res.json({ success: true, ...(await service.getFournisseurCredits(parseId(req.params.id))) }));
export const addCredit    = asyncHandler(async (req, res) => res.status(201).json({ success: true, ...(await service.addFournisseurCredit(parseId(req.params.id), req.body)) }));
export const removeCredit = asyncHandler(async (req, res) => res.json({ success: true, ...(await service.deleteFournisseurCredit(parseId(req.params.id), parseId(req.params.creditId))) }));
