import { Router } from 'express';
import * as ctrl from './stat.controller';

const router = Router();
router.get('/', ctrl.get);

export default router;
