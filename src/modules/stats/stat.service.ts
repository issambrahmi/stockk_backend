import { pool } from '../../config/db';
import { RowDataPacket } from 'mysql2/promise';

/**
 * Analytics for the POS dashboard. One endpoint returns every widget:
 * KPI cards, CA/bénéfice timeseries, tickets-per-bucket, per-user sales,
 * best sellers (by qty & by profit), category share, stock alerts, top clients.
 *
 * Bénéfice = (vente_items.prix_vente − products.prix_achat) × quantite.
 * All figures are GROSS (sales only). Returns/retours are NOT included in any
 * statistic.
 */

const DAY = 'COALESCE(v.date_vente, DATE(v.created_at))';        // sale date
const PROFIT = '((vi.prix_vente - p.prix_achat) * vi.quantite - vi.remise)'; // sale profit, minus line discount

const MONTHS_FR = ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'];
const WEEK_FR = ['Sam', 'Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven']; // week starts Saturday

type Period = 'jour' | 'semaine' | 'mois' | 'annee';
interface Bucket { key: string; label: string; }
interface RangeInfo {
  period: Period;
  from: string; to: string;
  prevFrom: string; prevTo: string;
  buckets: Bucket[];
  keySql: string;     // bucket key for ventes (alias v)
}

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

function computeRange(periodRaw: string, dateStr?: string): RangeInfo {
  const map: Record<string, Period> = {
    jour: 'jour', day: 'jour',
    semaine: 'semaine', week: 'semaine',
    mois: 'mois', month: 'mois',
    annee: 'annee', 'année': 'annee', year: 'annee',
  };
  const period = map[String(periodRaw || 'semaine').toLowerCase()] || 'semaine';
  const base = dateStr ? new Date(`${dateStr}T00:00:00`) : new Date();
  base.setHours(0, 0, 0, 0);

  const dateKey = (day: string) => `DATE_FORMAT(${day}, '%Y-%m-%d')`;
  const monthKey = (day: string) => `MONTH(${day})`;

  if (period === 'jour') {
    const from = iso(base), to = from;
    const prev = iso(addDays(base, -1));
    const buckets: Bucket[] = Array.from({ length: 24 }, (_, h) => ({ key: String(h), label: `${h}h` }));
    return { period, from, to, prevFrom: prev, prevTo: prev, buckets, keySql: 'HOUR(v.created_at)' };
  }

  if (period === 'semaine') {
    const start = addDays(base, -((base.getDay() + 1) % 7)); // back to Saturday
    const from = iso(start), to = iso(addDays(start, 6));
    const prevStart = addDays(start, -7);
    const buckets: Bucket[] = Array.from({ length: 7 }, (_, i) => ({ key: iso(addDays(start, i)), label: WEEK_FR[i] }));
    return { period, from, to, prevFrom: iso(prevStart), prevTo: iso(addDays(prevStart, 6)), buckets, keySql: dateKey(DAY) };
  }

  if (period === 'mois') {
    const start = new Date(base.getFullYear(), base.getMonth(), 1);
    const end = new Date(base.getFullYear(), base.getMonth() + 1, 0);
    const prevStart = new Date(base.getFullYear(), base.getMonth() - 1, 1);
    const prevEnd = new Date(base.getFullYear(), base.getMonth(), 0);
    const buckets: Bucket[] = Array.from({ length: end.getDate() }, (_, i) => {
      const d = new Date(base.getFullYear(), base.getMonth(), i + 1);
      return { key: iso(d), label: String(i + 1) };
    });
    return { period, from: iso(start), to: iso(end), prevFrom: iso(prevStart), prevTo: iso(prevEnd), buckets, keySql: dateKey(DAY) };
  }

  // annee
  const y = base.getFullYear();
  const buckets: Bucket[] = MONTHS_FR.map((label, i) => ({ key: String(i + 1), label }));
  return { period, from: `${y}-01-01`, to: `${y}-12-31`, prevFrom: `${y - 1}-01-01`, prevTo: `${y - 1}-12-31`, buckets, keySql: monthKey(DAY) };
}

const num = (v: any) => Number(v) || 0;
const round = (v: number, d = 1) => { const f = 10 ** d; return Math.round(v * f) / f; };
const pct = (cur: number, prev: number) => (prev ? round(((cur - prev) / prev) * 100) : cur > 0 ? 100 : 0);

// totals (gross, sales only) for a date range
async function rangeTotals(from: string, to: string) {
  const [t] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS tickets, COALESCE(SUM(total), 0) AS ca
     FROM ventes v WHERE ${DAY} BETWEEN ? AND ?`, [from, to]
  );
  const [b] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(vi.quantite), 0) AS articles, COALESCE(SUM(${PROFIT}), 0) AS benefice
     FROM vente_items vi JOIN ventes v ON v.id = vi.vente_id
     LEFT JOIN products p ON p.id = vi.product_id
     WHERE ${DAY} BETWEEN ? AND ?`, [from, to]
  );

  const tickets = num(t[0].tickets);
  const ca = num(t[0].ca);
  const articles = num(b[0].articles);
  const benefice = num(b[0].benefice);
  return {
    tickets, ca, articles, benefice,
    panier: tickets ? ca / tickets : 0,
    marge: ca ? (benefice / ca) * 100 : 0,
  };
}

export async function getStats(q: any) {
  const r = computeRange(q.period, q.date);
  const p = [r.from, r.to];

  // ---- KPI cards (with delta vs previous period) ----
  const cur = await rangeTotals(r.from, r.to);
  const prev = await rangeTotals(r.prevFrom, r.prevTo);
  const kpis = {
    chiffre_affaires: { value: round(cur.ca, 2), delta_pct: pct(cur.ca, prev.ca) },
    benefice_net:     { value: round(cur.benefice, 2), delta_pct: pct(cur.benefice, prev.benefice) },
    marge_moyenne:    { value: round(cur.marge), delta_pct: pct(cur.marge, prev.marge) },
    tickets:          { value: cur.tickets, delta_pct: pct(cur.tickets, prev.tickets) },
    panier_moyen:     { value: round(cur.panier, 2), delta_pct: pct(cur.panier, prev.panier) },
    articles_vendus:  { value: round(cur.articles, 3), delta_pct: pct(cur.articles, prev.articles) },
  };

  // ---- Timeseries: CA + bénéfice (net) + tickets per bucket ----
  const [tsTk] = await pool.query<RowDataPacket[]>(
    `SELECT ${r.keySql} AS k, COUNT(*) AS tickets, COALESCE(SUM(total), 0) AS ca
     FROM ventes v WHERE ${DAY} BETWEEN ? AND ? GROUP BY k`, p
  );
  const [tsBn] = await pool.query<RowDataPacket[]>(
    `SELECT ${r.keySql} AS k, COALESCE(SUM(${PROFIT}), 0) AS benefice
     FROM vente_items vi JOIN ventes v ON v.id = vi.vente_id
     LEFT JOIN products p ON p.id = vi.product_id
     WHERE ${DAY} BETWEEN ? AND ? GROUP BY k`, p
  );
  const tkMap = new Map(tsTk.map((x: any) => [String(x.k), x]));
  const bnMap = new Map(tsBn.map((x: any) => [String(x.k), x]));
  const timeseries = r.buckets.map((b) => ({
    label: b.label,
    ca: round(num(tkMap.get(b.key)?.ca), 2),
    tickets: num(tkMap.get(b.key)?.tickets),
    benefice: round(num(bnMap.get(b.key)?.benefice), 2),
  }));

  // ---- Ventes par utilisateur (gross) ----
  const [uTk] = await pool.query<RowDataPacket[]>(
    `SELECT v.user_id, COUNT(*) AS tickets, COALESCE(SUM(total), 0) AS ca
     FROM ventes v WHERE ${DAY} BETWEEN ? AND ? GROUP BY v.user_id`, p
  );
  const [uBn] = await pool.query<RowDataPacket[]>(
    `SELECT v.user_id, COALESCE(SUM(${PROFIT}), 0) AS benefice
     FROM vente_items vi JOIN ventes v ON v.id = vi.vente_id
     LEFT JOIN products p ON p.id = vi.product_id
     WHERE ${DAY} BETWEEN ? AND ? GROUP BY v.user_id`, p
  );
  const [users] = await pool.query<RowDataPacket[]>('SELECT id, nom, role FROM users');

  const agg = new Map<string, { user_id: any; tickets: number; ca: number; benefice: number }>();
  const bump = (uid: any) => {
    const k = String(uid);
    if (!agg.has(k)) agg.set(k, { user_id: uid, tickets: 0, ca: 0, benefice: 0 });
    return agg.get(k)!;
  };
  uTk.forEach((x: any) => { const a = bump(x.user_id); a.tickets += num(x.tickets); a.ca += num(x.ca); });
  uBn.forEach((x: any) => { bump(x.user_id).benefice += num(x.benefice); });

  const uInfo = new Map(users.map((u: any) => [String(u.id), u]));
  const totalTickets = uTk.reduce((s: number, x: any) => s + num(x.tickets), 0);
  const ventes_par_utilisateur = {
    total_tickets: totalTickets,
    users: [...agg.values()]
      .map((a) => {
        const info = uInfo.get(String(a.user_id));
        return {
          user_id: a.user_id,
          nom: info?.nom ?? 'Sans utilisateur',
          role: info?.role ?? null,
          tickets: a.tickets,
          percent: totalTickets ? round((a.tickets / totalTickets) * 100) : 0,
          ca: round(a.ca, 2),
          benefice: round(a.benefice, 2),
        };
      })
      .sort((a, b) => b.tickets - a.tickets),
  };

  // ---- Meilleures ventes (gross, top 10 by qty & by profit) ----
  const topSql = (orderBy: string) =>
    `SELECT vi.product_id, p.designation, c.name AS categorie,
        COALESCE(SUM(vi.quantite), 0) AS quantite,
        COALESCE(SUM(vi.prix_total), 0) AS ca,
        COALESCE(SUM(${PROFIT}), 0) AS benefice
     FROM vente_items vi JOIN ventes v ON v.id = vi.vente_id
     LEFT JOIN products p ON p.id = vi.product_id
     LEFT JOIN categories c ON c.id = p.category_id
     WHERE ${DAY} BETWEEN ? AND ?
     GROUP BY vi.product_id, p.designation, c.name
     ORDER BY ${orderBy} DESC LIMIT 10`;
  const [topQ] = await pool.query<RowDataPacket[]>(topSql('quantite'), p);
  const [topB] = await pool.query<RowDataPacket[]>(topSql('benefice'), p);
  const shapeTop = (rows: RowDataPacket[]) => rows.map((x: any) => ({
    product_id: x.product_id,
    designation: x.designation,
    categorie: x.categorie ?? 'Sans catégorie',
    quantite: round(num(x.quantite), 3),
    ca: round(num(x.ca), 2),
    benefice: round(num(x.benefice), 2),
  }));
  const meilleures_ventes = { par_quantite: shapeTop(topQ), par_benefice: shapeTop(topB) };

  // ---- Catégories (part du CA, gross) ----
  const [cats] = await pool.query<RowDataPacket[]>(
    `SELECT c.id AS category_id, c.name AS nom, COALESCE(SUM(vi.prix_total), 0) AS ca
     FROM vente_items vi JOIN ventes v ON v.id = vi.vente_id
     LEFT JOIN products p ON p.id = vi.product_id
     LEFT JOIN categories c ON c.id = p.category_id
     WHERE ${DAY} BETWEEN ? AND ?
     GROUP BY c.id, c.name
     ORDER BY ca DESC`, p
  );
  const catTotal = cats.reduce((s: number, x: any) => s + num(x.ca), 0);
  const categories = cats.map((x: any) => ({
    category_id: x.category_id,
    nom: x.nom ?? 'Sans catégorie',
    ca: round(num(x.ca), 2),
    percent: catTotal ? round((num(x.ca) / catTotal) * 100) : 0,
  }));

  // ---- Alertes de stock (current state) ----
  const [alerts] = await pool.query<RowDataPacket[]>(
    `SELECT id AS product_id, designation, quantite, qnt_alerte
     FROM products
     WHERE qnt_alerte > 0 AND quantite <= qnt_alerte
     ORDER BY (quantite / qnt_alerte) ASC
     LIMIT 20`
  );
  const alertes_stock = alerts.map((x: any) => ({
    product_id: x.product_id,
    designation: x.designation,
    quantite: num(x.quantite),
    qnt_alerte: num(x.qnt_alerte),
    percent: x.qnt_alerte ? Math.round((num(x.quantite) / num(x.qnt_alerte)) * 100) : 0,
  }));

  // ---- Top clients (CA + tickets ranged; solde crédit all-time) ----
  const [cl] = await pool.query<RowDataPacket[]>(
    `SELECT v.client_id, COUNT(*) AS tickets, COALESCE(SUM(total), 0) AS ca
     FROM ventes v WHERE ${DAY} BETWEEN ? AND ?
     GROUP BY v.client_id ORDER BY ca DESC LIMIT 10`, p
  );
  const [soldes] = await pool.query<RowDataPacket[]>(
    `SELECT client_id,
        SUM(CASE type WHEN 'versement' THEN montant ELSE -montant END) AS solde
     FROM client_credits GROUP BY client_id`
  );
  const [clientNames] = await pool.query<RowDataPacket[]>('SELECT id, nom FROM clients');
  const nameMap = new Map(clientNames.map((c: any) => [String(c.id), c.nom]));
  const soldeMap = new Map(soldes.map((s: any) => [String(s.client_id), num(s.solde)]));
  const top_clients = cl.map((x: any) => ({
    client_id: x.client_id,
    nom: x.client_id ? (nameMap.get(String(x.client_id)) ?? 'Client supprimé') : 'Client de passage',
    tickets: num(x.tickets),
    ca: round(num(x.ca), 2),
    solde: x.client_id ? round(soldeMap.get(String(x.client_id)) ?? 0, 2) : 0,
  }));

  return {
    period: r.period,
    range: { from: r.from, to: r.to },
    previous_range: { from: r.prevFrom, to: r.prevTo },
    kpis,
    timeseries,
    ventes_par_utilisateur,
    meilleures_ventes,
    categories,
    alertes_stock,
    top_clients,
  };
}
