// Servidor de producción: sirve la SPA (dist/) y hace de proxy autenticado a Gemini.
// La API key de Gemini vive SOLO aquí (GEMINI_API_KEY); el navegador nunca la recibe.
// Login: Google ID token verificado en el servidor → sesión firmada con HMAC (SESSION_SECRET).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = process.env.DIST_DIR || path.resolve(__dirname, '../dist');
const PORT = Number(process.env.PORT) || 80;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const ALLOWED_DOMAIN = (process.env.ALLOWED_DOMAIN || 'zebradigital.marketing').toLowerCase();
const SESSION_SECRET = process.env.SESSION_SECRET || '';
const SESSION_DAYS = 7;
const GEMINI_URL = 'https://generativelanguage.googleapis.com';
// Solo los modelos que usa la app; evita que una sesión robada use modelos caros.
const ALLOWED_MODELS = (process.env.GEMINI_MODELS || 'gemini-3-flash-preview').split(',').map((m) => m.trim());
const MAX_BODY = 32 * 1024 * 1024; // inline ≤ ~20 MB y chunks de subida de 8 MB
const RATE_PER_HOUR = Number(process.env.RATE_PER_HOUR) || 600; // peticiones a Gemini por usuario/hora

if (!GEMINI_API_KEY) console.warn('⚠️  GEMINI_API_KEY no definido: la transcripción fallará');
if (!SESSION_SECRET || SESSION_SECRET.length < 32) console.warn('⚠️  SESSION_SECRET ausente o corto (<32): no se emitirán sesiones');
if (!GOOGLE_CLIENT_ID) console.warn('⚠️  GOOGLE_CLIENT_ID no definido: el login fallará');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const sendJson = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};

const readRaw = async (req) => {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new HttpError(413, 'El archivo es demasiado grande para una sola petición');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
};

// ---- Sesión firmada ----
const sign = (data) => crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');

const issueToken = (session) => {
  const body = Buffer.from(JSON.stringify(session)).toString('base64url');
  return `${body}.${sign(body)}`;
};

const requireSession = (req) => {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  const [body, sig] = token.split('.');
  if (!body || !sig || !SESSION_SECRET || SESSION_SECRET.length < 32) throw new HttpError(401, 'Sesión inválida o expirada');
  const expected = sign(body);
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    throw new HttpError(401, 'Sesión inválida o expirada');
  }
  let s;
  try {
    s = JSON.parse(Buffer.from(body, 'base64url').toString());
  } catch {
    throw new HttpError(401, 'Sesión inválida o expirada');
  }
  if (!s.exp || s.exp * 1000 <= Date.now() || !String(s.email || '').endsWith('@' + ALLOWED_DOMAIN)) {
    throw new HttpError(401, 'Sesión inválida o expirada');
  }
  return s;
};

// ---- Límite de uso por usuario (en memoria, ventana de 1 hora) ----
const usage = new Map();
const checkRate = (email) => {
  const now = Date.now();
  const u = usage.get(email);
  if (!u || now - u.start > 3600_000) {
    usage.set(email, { start: now, n: 1 });
    return;
  }
  if (++u.n > RATE_PER_HOUR) throw new HttpError(429, 'Demasiadas peticiones en la última hora. Intenta más tarde.');
};

// ---- Login con Google ----
const loginGoogle = async (req, res) => {
  let credential;
  try {
    ({ credential } = JSON.parse((await readRaw(req)).toString() || '{}'));
  } catch {
    throw new HttpError(400, 'JSON inválido');
  }
  if (!credential) throw new HttpError(400, 'Falta credential');
  if (!SESSION_SECRET || SESSION_SECRET.length < 32) throw new HttpError(500, 'SESSION_SECRET no configurado');
  const r = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`);
  if (!r.ok) throw new HttpError(401, 'No pudimos validar tu identidad de Google. Inténtalo de nuevo.');
  const p = await r.json();
  if (!GOOGLE_CLIENT_ID || p.aud !== GOOGLE_CLIENT_ID) throw new HttpError(401, 'Token de Google para otra aplicación.');
  const email = String(p.email || '').toLowerCase();
  // Exige cuenta del Workspace (hd) y correo del dominio.
  if (String(p.hd || '').toLowerCase() !== ALLOWED_DOMAIN || !email.endsWith('@' + ALLOWED_DOMAIN)) {
    throw new HttpError(403, `Acceso restringido a cuentas @${ALLOWED_DOMAIN}.`);
  }
  if (String(p.email_verified) !== 'true') throw new HttpError(403, 'Tu correo de Google no está verificado.');
  const session = {
    email,
    name: String(p.name || email),
    picture: String(p.picture || ''),
    exp: Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400,
  };
  return sendJson(res, 200, { session, token: issueToken(session) });
};

// ---- Proxy a Gemini (solo las rutas que usa la app) ----
const MODEL_RE = /^\/v1beta\/models\/([\w.-]+):generateContent$/;
const routeAllowed = (method, p, query) => {
  const m = p.match(MODEL_RE);
  if (method === 'POST' && m) return ALLOWED_MODELS.includes(m[1]);
  if (method === 'POST' && p === '/upload/v1beta/files') return true; // inicio o chunks de subida reanudable
  if (method === 'GET' && /^\/v1beta\/files\/[\w-]+$/.test(p) && !query) return true;
  return false;
};

const FORWARD_REQ = ['content-type', 'x-goog-upload-protocol', 'x-goog-upload-command', 'x-goog-upload-offset',
  'x-goog-upload-header-content-length', 'x-goog-upload-header-content-type', 'x-goog-upload-file-name'];

const proxyGemini = async (req, res, upstreamPath, search) => {
  const s = requireSession(req);
  if (!routeAllowed(req.method, upstreamPath, search.replace(/^\?/, '').split('&').filter((kv) => !/^(upload_id|upload_protocol)=/.test(kv)).join('&'))) {
    throw new HttpError(404, 'Ruta de Gemini no permitida');
  }
  if (!GEMINI_API_KEY) throw new HttpError(503, 'El servidor no tiene configurada la clave de Gemini');
  checkRate(s.email);

  const headers = { 'x-goog-api-key': GEMINI_API_KEY };
  for (const h of FORWARD_REQ) if (req.headers[h]) headers[h] = req.headers[h];
  const body = req.method === 'GET' ? undefined : await readRaw(req);

  const upstream = await fetch(GEMINI_URL + upstreamPath + search, { method: req.method, headers, body });
  const out = { 'Cache-Control': 'no-store' };
  for (const [k, v] of upstream.headers) {
    if (k === 'content-type' || k.startsWith('x-goog-upload-')) out[k] = v;
  }
  res.writeHead(upstream.status, out);
  if (upstream.body) for await (const c of upstream.body) res.write(c);
  res.end();
};

// ---- Archivos estáticos (SPA) ----
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const serveStatic = (req, res, pathname) => {
  let file = path.join(DIST, path.normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    file = path.join(DIST, 'index.html'); // SPA fallback
  }
  const ext = path.extname(file).toLowerCase();
  const isIndex = file.endsWith('index.html');
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': isIndex ? 'no-cache, no-store, must-revalidate' : 'public, max-age=31536000, immutable',
    'X-Frame-Options': 'SAMEORIGIN',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
};

const server = http.createServer(async (req, res) => {
  const { pathname, search } = new URL(req.url, 'http://localhost');
  if (pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('healthy\n');
  }
  try {
    if (pathname === '/api/auth/google' && req.method === 'POST') return await loginGoogle(req, res);
    if (pathname.startsWith('/api/gemini/')) return await proxyGemini(req, res, pathname.slice('/api/gemini'.length), search);
    // El SDK reescribe la URL de subida reanudable al host de la app conservando su ruta.
    if (pathname === '/upload/v1beta/files') return await proxyGemini(req, res, pathname, search);
    if (pathname.startsWith('/api/')) throw new HttpError(404, 'Ruta no encontrada');
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    if (res.headersSent) return res.end();
    return sendJson(res, status, { error: status === 500 ? 'Error interno del servidor' : err.message });
  }
  serveStatic(req, res, pathname);
});

// Las transcripciones largas pueden tardar varios minutos.
server.requestTimeout = 15 * 60 * 1000;
server.headersTimeout = 15 * 60 * 1000;
server.listen(PORT, () => console.log(`🚀 Servidor escuchando en :${PORT}`));
