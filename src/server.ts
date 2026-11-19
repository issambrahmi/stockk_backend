import http from 'http';
import { app } from './app';
import { env } from './config/env';
import { pool } from './config/db';
import { scannerHub } from './modules/scanner/scanner.hub';

(async () => {
  try {
    await pool.query('SELECT 1');
    console.log('\u2713 Database connected');
    const server = http.createServer(app);
    scannerHub.attach(server); // phone-as-scanner relay (WebSocket at /scanner)
    server.listen(env.port, () => console.log(`\u2713 API running on http://localhost:${env.port}`));
  } catch (err) {
    console.error('Failed to start:', err);
    process.exit(1);
  }
})();
