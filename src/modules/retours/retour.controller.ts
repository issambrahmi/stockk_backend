import { asyncHandler } from '../../utils/asyncHandler';
import * as service from './retour.service';
import { ApiError } from '../../utils/ApiError';

const parseId = (v: any) => { const n = Number(v); if (!n) throw new ApiError(400, 'Invalid id'); return n; };

export const create = asyncHandler(async (req, res) => res.status(201).json({ success: true, data: await service.createRetour(req.body) }));
export const list   = asyncHandler(async (req, res) => res.json({ success: true, ...(await service.listRetours(req.query)) }));
export const getOne = asyncHandler(async (req, res) => res.json({ success: true, data: await service.getRetourById(parseId(req.params.id)) }));
export const remove = asyncHandler(async (req, res) => { await service.deleteRetour(parseId(req.params.id)); res.json({ success: true, message: 'Retour deleted' }); });
