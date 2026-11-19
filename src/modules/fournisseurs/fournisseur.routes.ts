import { Router } from 'express';
import * as ctrl from './fournisseur.controller';

const router = Router();
router.get('/stats', ctrl.stats);
router.get('/', ctrl.list);
router.post('/', ctrl.create);
router.put('/:id', ctrl.update);
router.delete('/:id', ctrl.remove);

router.get('/:id/credits', ctrl.listCredits);
router.post('/:id/credits', ctrl.addCredit);
router.delete('/:id/credits/:creditId', ctrl.removeCredit);

export default router;
