import { Router } from 'express';
import * as ctrl from './retour.controller';

const router = Router();
router.get('/', ctrl.list);
router.post('/', ctrl.create);
router.get('/:id', ctrl.getOne);
router.delete('/:id', ctrl.remove);

export default router;
