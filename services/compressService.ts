import { loadSession } from './session';
import { baseName } from '../utils/format';

// Compresión con FFmpeg en el servidor (server/index.mjs, rutas /api/compress).
// Se sube en trozos porque el proxy de EasyPanel corta peticiones de más de 60 s.
export type CompressLevel = 'ligera' | 'media' | 'fuerte';

const CHUNK_BYTES = 8 * 1024 * 1024;

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const s = loadSession();
  if (!s) throw new Error('Tu sesión expiró. Vuelve a iniciar sesión.');
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers: { ...init.headers, Authorization: `Bearer ${s.token}` } });
  } catch {
    throw new Error('Se perdió la conexión con el servidor. Intenta de nuevo.');
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) throw new Error('Tu sesión expiró. Cierra sesión y vuelve a entrar.');
    throw new Error(data.error || 'No se pudo comprimir el archivo.');
  }
  return res;
}

/** Sube el archivo, lo comprime y devuelve el id del trabajo y el tamaño final. */
export async function uploadAndCompress(
  file: File,
  level: CompressLevel,
  onUploadProgress: (fraction: number) => void,
  onCompressing: () => void,
): Promise<{ id: string; size: number }> {
  const { id } = await (await call('/api/compress', { method: 'POST' })).json();
  for (let offset = 0; offset < file.size; offset += CHUNK_BYTES) {
    await call(`/api/compress/${id}?offset=${offset}`, { method: 'PUT', body: file.slice(offset, offset + CHUNK_BYTES) });
    onUploadProgress(Math.min(1, (offset + CHUNK_BYTES) / file.size));
  }
  onCompressing();
  const { size } = await (await call(`/api/compress/${id}/run?level=${level}`, { method: 'POST' })).json();
  return { id, size };
}

/** Descarga el MP4 comprimido; el servidor lo borra después. */
export async function downloadCompressed(id: string, fileName: string): Promise<void> {
  // shortcut: arma el archivo como blob en memoria; si los resultados superan ~1–2 GB, cambiar a enlace firmado de un solo uso.
  const blob = await (await call(`/api/compress/${id}/download`)).blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${baseName(fileName)}-comprimido.mp4`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
