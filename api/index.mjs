import pg from 'pg';
import { googleConnect } from '../server/google-connect.mjs';
import { Readable } from 'node:stream';
import worker from '../dist/server/index.js';
import { database } from '../server/postgres.mjs';
import { storage } from '../server/storage.mjs';

pg.types.setTypeParser(20, value => Number(value));
let services;
function environment() {
  const missing = ['DATABASE_URL', 'BLOB_READ_WRITE_TOKEN', 'FAMILY_PIN_HASHES'].filter(key => !process.env[key]);
  if (missing.length) {
    const error = new Error('Missing server configuration');
    error.code = 'CONFIGURATION_MISSING';
    error.missing = missing;
    throw error;
  }
  if (!services) {
    const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3, idleTimeoutMillis: 10000, connectionTimeoutMillis: 10000 });
    pool.on('error', error => console.error('Database connection failed', error.code));
    services = {
      DB: database(pool),
      googleConnect,
      BUCKET: storage()
    };
  }
  return { ...services, FAMILY_PIN_HASHES: process.env.FAMILY_PIN_HASHES, TEMPORARY_PIN_CREDENTIAL: process.env.TEMPORARY_PIN_CREDENTIAL };
}

export default async function handler(req, res) {
  try {
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
    }
    // Vercel overwrites x-forwarded-for. Never trust a client-supplied Cloudflare IP.
    headers.set('cf-connecting-ip', String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? 'unknown').split(',')[0].trim());
    const url = 'https://' + req.headers.host + req.url;
    const init = { method: req.method, headers };
    if (!['GET', 'HEAD'].includes(req.method)) {
      if (req.body !== undefined) {
        init.body = typeof req.body === 'string' || Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body);
        headers.delete('content-length');
      } else {
        init.body = Readable.toWeb(req);
        init.duplex = 'half';
      }
    }
    const response = await worker.fetch(new Request(url, init), environment());
    res.statusCode = response.status;
    for (const [key, value] of response.headers) res.setHeader(key, value);
    if (req.method === 'HEAD' || !response.body) return res.end();
    Readable.fromWeb(response.body).pipe(res);
  } catch (error) {
    console.error('Configuration/request failed', error.code ?? error.name, error.missing ?? []);
    res.statusCode = 503;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(error.code === 'CONFIGURATION_MISSING'
      ? { error: 'Configure estas variáveis na Vercel em Settings > Environment Variables e faça Redeploy.', code: error.code, missing: error.missing }
      : { error: 'Não foi possível iniciar o site. Confira os registros em Logs na Vercel.', code: 'SERVER_INITIALIZATION_FAILED' }));
  }
}
