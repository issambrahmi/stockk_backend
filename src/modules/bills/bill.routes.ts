import { Router } from 'express';
import * as ctrl from './bill.controller';

const router = Router();
router.post('/parse', ctrl.parse); // bill image (preferred) or text -> extracted + matched
router.post('/save', ctrl.save);   // reviewed    -> achat (restock)

export default router;
