import type { Server } from 'http';
import { WebSocketServer, WebSocket } from 'ws';

/**
 * Realtime relay that lets a phone act as a barcode scanner for the desktop app.
 *
 * Flow:
 *   • The desktop opens a WebSocket to  ws://<host>:<port>/scanner
 *   • While a *barcode field* is focused, the desktop sends { type:'arm', armed:true }
 *     (and { armed:false } on blur). Only armed desktops receive scans.
 *   • The phone POSTs /api/scanner/scan { code }. The hub forwards
 *     { type:'scan', code } to every armed desktop and reports whether it was
 *     delivered (i.e. a barcode field was focused somewhere).
 */
class ScannerHub {
  private wss: WebSocketServer | null = null;
  private armed = new Set<WebSocket>();

  attach(server: Server) {
    if (this.wss) return;
    this.wss = new WebSocketServer({ server, path: '/scanner' });

    this.wss.on('connection', (ws) => {
      ws.on('message', (raw) => {
        let msg: any;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (msg?.type === 'arm') {
          if (msg.armed) this.armed.add(ws);
          else this.armed.delete(ws);
        }
      });
      ws.on('close', () => this.armed.delete(ws));
      ws.on('error', () => this.armed.delete(ws));
      // greet so the client knows the relay is live
      try { ws.send(JSON.stringify({ type: 'hello' })); } catch { /* noop */ }
    });

    console.log('✓ Scanner relay ready on ws://…/scanner');
  }

  /** Forward a scanned code to every armed desktop. Returns how many got it. */
  broadcastScan(code: string): number {
    let delivered = 0;
    for (const ws of this.armed) {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'scan', code }));
          delivered++;
        } catch { /* drop */ }
      }
    }
    return delivered;
  }

  status() {
    const desktops = this.wss ? this.wss.clients.size : 0;
    return { armed: this.armed.size > 0, armedCount: this.armed.size, desktops };
  }
}

export const scannerHub = new ScannerHub();
