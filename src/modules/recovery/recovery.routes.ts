import express, { Router } from 'express';
import * as ctrl from './recovery.controller';

// NOTE: mounted in app.ts BEFORE the global express.json() (15 MB limit) because a
// backup can be much bigger than that.
const router = Router();

router.post('/export', ctrl.requireAdmin, express.json({ limit: '5mb' }), ctrl.exportBackup);
router.post(
  '/import',
  ctrl.requireAdmin,
  express.raw({ type: () => true, limit: '1gb' }),
  ctrl.importBackup,
);

router.use(ctrl.recoveryErrorHandler);

export default router;
