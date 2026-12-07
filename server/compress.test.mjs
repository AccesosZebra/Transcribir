// Prueba del compresor: levanta el servidor real y recorre subida en trozos → FFmpeg → descarga.
// Requiere ffmpeg en el PATH. Ejecutar: node --test server/compress.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SECRET = 'x'.repeat(40);
const PORT = 18000 + Math.floor(Math.random() * 1000);
const BASE = `http://127.0.0.1:${PORT}`;
let server;
let sample;

const token = (email) => {
  const body = Buffer.from(JSON.stringify({ email, exp: Math.floor(Date.now() / 1000) + 600 })).toString('base64url');
  return `${body}.${crypto.createHmac('sha256', SECRET).update(body).digest('base64url')}`;
};
const auth = (email = 'ana@zebradigital.marketing') => ({ Authorization: `Bearer ${token(email)}` });

before(async () => {
  sample = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'compress-test-')), 'muestra.mov');
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=641x361:rate=30:duration=4',
    '-f', 'lavfi', '-i', 'sine=duration=4', '-c:v', 'mjpeg', '-q:v', '2', '-c:a', 'pcm_s16le', sample]);
  server = spawn(process.execPath, ['server/index.mjs'], { env: { ...process.env, PORT: String(PORT), SESSION_SECRET: SECRET }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('el servidor no arrancó');
});
after(() => server?.kill());

const create = async () => (await (await fetch(`${BASE}/api/compress`, { method: 'POST', headers: auth() })).json()).id;

test('sube en dos trozos, comprime a MP4 más pequeño y borra al descargar', async () => {
  const data = fs.readFileSync(sample);
  const id = await create();
  const half = Math.floor(data.length / 2);
  for (const [offset, chunk] of [[0, data.subarray(0, half)], [half, data.subarray(half)]]) {
    const r = await fetch(`${BASE}/api/compress/${id}?offset=${offset}`, { method: 'PUT', headers: auth(), body: chunk });
    assert.equal(r.status, 200);
  }
  const run = await fetch(`${BASE}/api/compress/${id}/run?level=media`, { method: 'POST', headers: auth() });
  assert.equal(run.status, 200);
  const { size } = await run.json();
  assert.ok(size > 0 && size < data.length, `resultado ${size} debe ser menor que ${data.length}`);

  const dl = await fetch(`${BASE}/api/compress/${id}/download`, { headers: auth() });
  assert.equal(dl.status, 200);
  const out = Buffer.from(await dl.arrayBuffer());
  assert.equal(out.length, size);
  assert.equal(out.subarray(4, 8).toString(), 'ftyp'); // cabecera MP4

  await new Promise((r) => setTimeout(r, 100));
  const again = await fetch(`${BASE}/api/compress/${id}/download`, { headers: auth() });
  assert.equal(again.status, 404);
});

test('rechaza trozo fuera de orden, otra cuenta, nivel inválido y sin sesión', async () => {
  const id = await create();
  const bad = await fetch(`${BASE}/api/compress/${id}?offset=5`, { method: 'PUT', headers: auth(), body: 'abc' });
  assert.equal(bad.status, 409);
  await fetch(`${BASE}/api/compress/${id}?offset=0`, { method: 'PUT', headers: auth(), body: 'abc' });

  const other = await fetch(`${BASE}/api/compress/${id}/run?level=media`, { method: 'POST', headers: auth('otro@zebradigital.marketing') });
  assert.equal(other.status, 404);
  const level = await fetch(`${BASE}/api/compress/${id}/run?level=maxima`, { method: 'POST', headers: auth() });
  assert.equal(level.status, 400);
  const anon = await fetch(`${BASE}/api/compress`, { method: 'POST' });
  assert.equal(anon.status, 401);
  // Un archivo que no es video da 422, no 500.
  const junk = await fetch(`${BASE}/api/compress/${id}/run?level=fuerte`, { method: 'POST', headers: auth() });
  assert.equal(junk.status, 422);
});
