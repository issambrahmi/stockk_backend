import { asyncHandler } from '../../utils/asyncHandler';
import * as service from './auth.service';

export const login = asyncHandler(async (req, res) => {
  const { username, password } = req.body;
  res.json({ success: true, data: await service.login(username, password) });
});
