import { asyncHandler } from '../../utils/asyncHandler';
import * as service from './client.service';
import { ApiError } from '../../utils/ApiError';

const parseId = (v: any) => { const n = Number(v); if (!n) throw new ApiError(400, 'Invalid id'); return n; };

export const list    = asyncHandler(async (req, res) => res.json({ success: true, ...(await service.listClients(req.query)) }));
export const stats   = asyncHandler(async (_req, res) => res.json({ success: true, data: await service.getStats() }));
export const create  = asyncHandler(async (req, res) => res.status(201).json({ success: true, data: await service.createClient(req.body) }));
export const update  = asyncHandler(async (req, res) => res.json({ success: true, data: await service.updateClient(parseId(req.params.id), req.body) }));
export const remove  = asyncHandler(async (req, res) => { await service.deleteClient(parseId(req.params.id)); res.json({ success: true, message: 'Client deleted' }); });

export const listCredits  = asyncHandler(async (req, res) => res.json({ success: true, ...(await service.getClientCredits(parseId(req.params.id))) }));
export const addCredit    = asyncHandler(async (req, res) => res.status(201).json({ success: true, ...(await service.addClientCredit(parseId(req.params.id), req.body)) }));
export const removeCredit = asyncHandler(async (req, res) => res.json({ success: true, ...(await service.deleteClientCredit(parseId(req.params.id), parseId(req.params.creditId))) }));
