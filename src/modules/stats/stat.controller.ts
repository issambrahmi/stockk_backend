import { asyncHandler } from '../../utils/asyncHandler';
import * as service from './stat.service';

// GET /api/stats?period=jour|semaine|mois|annee&date=YYYY-MM-DD
export const get = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.getStats(req.query) });
});
