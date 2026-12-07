import { GoogleGenAI } from "@google/genai";

// Sesión emitida por el servidor (server/index.mjs) tras verificar el login de Google.
// La API key de Gemini nunca llega al navegador: todas las llamadas pasan por /api/gemini.
export interface Session {
  email: string;
  name?: string;
  picture?: string;
  exp: number;
  token: string;
}

const STORAGE_KEY = 'ZEBRA_SESSION';

export function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const s: Session = JSON.parse(raw);
    if (!s.token || !s.exp || s.exp * 1000 <= Date.now()) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return s;
  } catch {
    return null;
  }
}

export function clearSession(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
    // Restos de versiones anteriores, que guardaban la API key en el navegador.
    localStorage.removeItem('GEMINI_API_KEY');
    localStorage.removeItem('ZEBRA_USER');
  } catch {
    /* noop */
  }
}

/** Cambia el ID token de Google por una sesión del servidor. */
export async function loginWithGoogle(credential: string): Promise<Session> {
  let res: Response;
  try {
    res = await fetch('/api/auth/google', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ credential }),
    });
  } catch {
    throw new Error('No pudimos conectar con el servidor. Inténtalo de nuevo.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'No se pudo iniciar sesión.');
  const session: Session = { ...data.session, token: data.token };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  return session;
}

/** Cliente de Gemini que pasa por el proxy del servidor con la sesión del usuario. */
export function geminiClient(): GoogleGenAI {
  const s = loadSession();
  if (!s) throw new Error('Tu sesión expiró. Vuelve a iniciar sesión.');
  return new GoogleGenAI({
    apiKey: 'proxy', // el servidor la reemplaza por la clave real
    httpOptions: {
      baseUrl: `${window.location.origin}/api/gemini`,
      headers: { Authorization: `Bearer ${s.token}` },
    },
  });
}
