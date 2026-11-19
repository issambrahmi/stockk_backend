import { Router } from 'express';
import { scannerHub } from './scanner.hub';

const router = Router();

/** Phone posts a scanned barcode here; relayed to focused desktop barcode fields. */
router.post('/scan', (req, res) => {
  const code = String(req.body?.code ?? '').trim();
  if (!code) return res.status(400).json({ success: false, message: 'code requis' });
  const delivered = scannerHub.broadcastScan(code);
  res.json({ success: true, delivered: delivered > 0, targets: delivered });
});

/** The phone can poll this to show whether the desktop is ready (barcode field focused). */
router.get('/status', (_req, res) => {
  res.json({ success: true, ...scannerHub.status() });
});

export default router;
