import express, { Router } from 'express';
import * as ctrl from './recovery.controller';

// NOTE: mounted in app.ts BEFORE the global express.json() (15 MB limit) because a
// backup can be much bigger than that.
const router = Router();

// export (download): any active user + their own account password
// import (restore):   ADMIN ONLY + the admin's account password
router.post('/export', express.json({ limit: '5mb' }), ctrl.requireUserBody, ctrl.exportBackup);
router.post(
  '/import',
  express.raw({ type: () => true, limit: '1gb' }),
  ctrl.parseImportFrame,
  ctrl.requireAdminFrame,
  ctrl.importBackup,
);

router.use(ctrl.recoveryErrorHandler);

export default router;
