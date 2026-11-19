import { Router } from 'express';
import * as ctrl from './product.controller';

const router = Router();
router.get('/stats', ctrl.stats);              // before /:id
router.get('/favorites', ctrl.listFavorites);  // before /:id
router.get('/barcode/:code', ctrl.getByBarcode); // before /:id
router.get('/', ctrl.list);
router.get('/:id', ctrl.getOne);
router.post('/', ctrl.create);
router.put('/:id', ctrl.update);
router.delete('/:id', ctrl.remove);
router.post('/:id/favorite', ctrl.addFavorite);      // add to favorites
router.delete('/:id/favorite', ctrl.removeFavorite); // remove from favorites

export default router;
