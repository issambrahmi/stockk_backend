import express from 'express';
import cors from 'cors';
import authRoutes from './modules/auth/auth.routes';
import productRoutes from './modules/products/product.routes';
import userRoutes from './modules/users/user.routes';
import clientRoutes from './modules/clients/client.routes';
import fournisseurRoutes from './modules/fournisseurs/fournisseur.routes';
import achatRoutes from './modules/achats/achat.routes';
import venteRoutes from './modules/ventes/vente.routes';
import retourRoutes from './modules/retours/retour.routes';
import statRoutes from './modules/stats/stat.routes';
import billRoutes from './modules/bills/bill.routes';
import scannerRoutes from './modules/scanner/scanner.routes';
import recoveryRoutes from './modules/recovery/recovery.routes';
import { errorHandler } from './middlewares/errorHandler';

export const app = express();
app.use(cors());

// Backup / restore: needs its own (much bigger) body parsers, so it is mounted BEFORE express.json()
app.use('/api/recovery', recoveryRoutes);

app.use(express.json({ limit: '15mb' }));

app.get('/health', (_req, res) => res.json({ success: true, status: 'ok' }));

app.use('/api/auth', authRoutes);
app.use('/api/products', productRoutes);
app.use('/api/users', userRoutes);
app.use('/api/clients', clientRoutes);
app.use('/api/fournisseurs', fournisseurRoutes);
app.use('/api/achats', achatRoutes);
app.use('/api/ventes', venteRoutes);
app.use('/api/retours', retourRoutes);
app.use('/api/stats', statRoutes);
app.use('/api/bills', billRoutes);
app.use('/api/scanner', scannerRoutes);

// 404 for unknown routes
app.use((_req, res) => res.status(404).json({ success: false, message: 'Route not found' }));

app.use(errorHandler);
