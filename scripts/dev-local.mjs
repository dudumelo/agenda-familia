// Local preview with an in-memory database. Nothing is saved after closing.
// Run: npm run dev  (the first member with login uses PIN 123456, the next 123457, and so on)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { PGlite } from '@electric-sql/pglite';
import { database } from '../server/postgres.mjs';
import worker, { FAMILY } from '../dist/server/index.js';

const pins = {};
const port = Number(process.env.PORT ?? 3000);
const engine = new PGlite();
await engine.exec(await readFile(new URL('../database/schema.sql', import.meta.url), 'utf8'));
const client = {
  async query(q) { const r = typeof q === 'string' ? await engine.query(q) : await engine.query(q.text, q.values); return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length }; },
  release() {}
};
const hashes = {};
for (const [i, m] of FAMILY.members.filter(m => m.login).entries()) {
  const pin = String(123456 + i);
  pins[m.name] = pin;
  const salt = randomBytes(16).toString('hex');
  hashes[m.id] = { salt, hash: pbkdf2Sync(pin, salt, 100000, 32, 'sha256').toString('hex') };
}
const files = new Map();
const env = {
  DB: database({ query: client.query.bind(client), async connect() { return client; } }),
  FAMILY_PIN_HASHES: JSON.stringify(hashes),
  BUCKET: { async put(n, b, o) { files.set(n, { body: b, httpMetadata: o.httpMetadata }); }, async get(n) { return files.get(n) ?? null; } },
  googleConnect: async () => Response.json({ error: 'Google Agenda não está disponível no modo local.' }, { status: 503 })
};

http.createServer(async (req, res) => {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
  headers.set('cf-connecting-ip', req.socket.remoteAddress ?? 'local');
  const init = { method: req.method, headers };
  if (!['GET', 'HEAD'].includes(req.method)) { init.body = Readable.toWeb(req); init.duplex = 'half'; }
  const response = await worker.fetch(new Request('http://localhost:' + port + req.url, init), env);
  res.statusCode = response.status;
  for (const [key, value] of response.headers) res.setHeader(key, value);
  if (req.method === 'HEAD' || !response.body) return res.end();
  Readable.fromWeb(response.body).pipe(res);
}).listen(port, () => console.log(`Modo local em http://localhost:${port} · PINs: ${Object.entries(pins).map(([n, p]) => n + ' ' + p).join(', ')}`));
