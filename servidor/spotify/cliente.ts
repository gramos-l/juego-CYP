/**
 * Cliente de la API web de Spotify con la cuenta del DJ (inicio de sesión PKCE: sin secreto de cliente).
 * Guarda el token en un archivo del Mac y lo renueva solo. La red se inyecta para poder probarlo sin Spotify.
 */
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

/**
 * user-read-private: lo exige Spotify para buscar con `market=from_token` (solo canciones que se pueden oír en el
 * país de la cuenta). Sin él, todas las búsquedas fallan con 403 «Insufficient client scope».
 */
export const PERMISOS = 'user-read-playback-state user-modify-playback-state user-read-private';
const CUENTAS = 'https://accounts.spotify.com';
const API = 'https://api.spotify.com/v1';
/** Se renueva el token un minuto antes de que caduque. */
const MARGEN_MS = 60_000;
/** Un inicio de sesión a medias caduca a los 10 minutos. */
const VIDA_INICIO_MS = 10 * 60_000;

export type Resultado<T> = { ok: true; datos: T } | { ok: false; error: string };

/** La parte de `fetch` que se usa. En las pruebas es falsa. */
export type Red = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{ status: number; headers: { get(nombre: string): string | null }; text(): Promise<string> }>;

const redReal: Red = (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });

export interface Credenciales {
  clientId: string;
  refreshToken?: string;
  accessToken?: string;
  /** Milisegundos (Date.now) en que caduca el accessToken. */
  caduca?: number;
  /** Permisos que Spotify concedió al iniciar sesión. */
  permisos?: string;
}

/** Dónde se guardan las credenciales. En la app real, un archivo que solo puede leer el usuario del Mac. */
export interface Almacen {
  leer(): Credenciales | null;
  guardar(c: Credenciales | null): void;
}

export function almacenEnArchivo(ruta: string): Almacen {
  return {
    leer() {
      if (!existsSync(ruta)) return null;
      try {
        const c = JSON.parse(readFileSync(ruta, 'utf8')) as Credenciales;
        return typeof c.clientId === 'string' ? c : null;
      } catch {
        return null;
      }
    },
    guardar(c) {
      if (c === null) return rmSync(ruta, { force: true });
      writeFileSync(ruta, JSON.stringify(c), { mode: 0o600 });
      chmodSync(ruta, 0o600);
    },
  };
}

export const CLIENT_ID_VALIDO = /^[0-9a-f]{32}$/i;

const base64url = (b: Buffer) => b.toString('base64url');

interface InicioPendiente {
  verificador: string;
  redireccion: string;
  caduca: number;
}

export class ClienteSpotify {
  private pendientes = new Map<string, InicioPendiente>();
  private renovando: Promise<Resultado<string>> | null = null;

  constructor(
    private readonly almacen: Almacen,
    private readonly red: Red = redReal,
    private readonly ahora: () => number = Date.now,
  ) {}

  // ---------- Cuenta ----------

  get clientId(): string | null {
    return this.almacen.leer()?.clientId ?? null;
  }

  get conectado(): boolean {
    return Boolean(this.almacen.leer()?.refreshToken);
  }

  /** Conectado, pero con una sesión de antes que no tiene todos los permisos que el juego necesita ahora. */
  get faltanPermisos(): boolean {
    const c = this.almacen.leer();
    if (!c?.refreshToken) return false;
    const concedidos = (c.permisos ?? '').split(' ');
    return PERMISOS.split(' ').some((p) => !concedidos.includes(p));
  }

  /** Cambiar el Client ID borra la sesión: era de otra app de Spotify. */
  fijarClientId(clientId: string): Resultado<null> {
    if (!CLIENT_ID_VALIDO.test(clientId)) return { ok: false, error: 'El Client ID son 32 letras y números (cópialo del panel de Spotify).' };
    const actual = this.almacen.leer();
    if (actual?.clientId === clientId) return { ok: true, datos: null };
    this.almacen.guardar({ clientId });
    return { ok: true, datos: null };
  }

  desconectar(): void {
    const actual = this.almacen.leer();
    this.almacen.guardar(actual ? { clientId: actual.clientId } : null);
  }

  /** URL de la página de Spotify donde el DJ inicia sesión y da permiso. */
  urlInicio(redireccion: string): Resultado<string> {
    const clientId = this.clientId;
    if (!clientId) return { ok: false, error: 'Primero guarda el Client ID de tu app de Spotify.' };
    const verificador = base64url(randomBytes(64));
    const estado = base64url(randomBytes(16));
    const ahora = this.ahora();
    for (const [clave, p] of this.pendientes) if (p.caduca < ahora) this.pendientes.delete(clave);
    this.pendientes.set(estado, { verificador, redireccion, caduca: ahora + VIDA_INICIO_MS });
    const q = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redireccion,
      scope: PERMISOS,
      state: estado,
      code_challenge_method: 'S256',
      code_challenge: base64url(createHash('sha256').update(verificador).digest()),
    });
    return { ok: true, datos: `${CUENTAS}/authorize?${q}` };
  }

  /** Spotify vuelve con un código de un solo uso: se cambia por los tokens. */
  async completarInicio(codigo: string, estado: string): Promise<Resultado<null>> {
    const pendiente = this.pendientes.get(estado);
    this.pendientes.delete(estado);
    const clientId = this.clientId;
    if (!pendiente || pendiente.caduca < this.ahora() || !clientId) {
      return { ok: false, error: 'Ese inicio de sesión ya no vale. Vuelve a pulsar «Conectar con Spotify».' };
    }
    const r = await this.pedirToken({
      grant_type: 'authorization_code',
      code: codigo,
      redirect_uri: pendiente.redireccion,
      client_id: clientId,
      code_verifier: pendiente.verificador,
    });
    return r.ok ? { ok: true, datos: null } : r;
  }

  private async pedirToken(campos: Record<string, string>): Promise<Resultado<string>> {
    let respuesta;
    try {
      respuesta = await this.red(`${CUENTAS}/api/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(campos).toString(),
      });
    } catch {
      return { ok: false, error: 'No se puede hablar con Spotify: ¿hay internet?' };
    }
    const cuerpo = leerJson(await respuesta.text());
    if (respuesta.status !== 200 || typeof cuerpo.access_token !== 'string') {
      if (cuerpo.error === 'invalid_grant') {
        this.desconectar();
        return { ok: false, error: 'La sesión de Spotify ya no vale: vuelve a conectar en Ajustes.' };
      }
      if (cuerpo.error === 'invalid_client') return { ok: false, error: 'Spotify no reconoce el Client ID: revísalo en Ajustes.' };
      return { ok: false, error: `Spotify no dio permiso (${String(cuerpo.error_description ?? cuerpo.error ?? respuesta.status)}).` };
    }
    const actual = this.almacen.leer();
    if (!actual) return { ok: false, error: 'Falta el Client ID.' };
    const refresh = typeof cuerpo.refresh_token === 'string' ? cuerpo.refresh_token : actual.refreshToken;
    const permisos = typeof cuerpo.scope === 'string' ? cuerpo.scope : actual.permisos;
    this.almacen.guardar({
      ...(permisos !== undefined ? { permisos } : {}),
      clientId: actual.clientId,
      accessToken: cuerpo.access_token,
      caduca: this.ahora() + Number(cuerpo.expires_in ?? 3600) * 1000,
      ...(refresh ? { refreshToken: refresh } : {}),
    });
    return { ok: true, datos: cuerpo.access_token };
  }

  /** Un token válido; lo renueva si caduca. Dos peticiones a la vez comparten la misma renovación. */
  private async token(forzarRenovacion = false): Promise<Resultado<string>> {
    const c = this.almacen.leer();
    if (!c?.refreshToken) return { ok: false, error: 'Spotify no está conectado: conéctalo en Ajustes.' };
    if (!forzarRenovacion && c.accessToken && (c.caduca ?? 0) - MARGEN_MS > this.ahora()) return { ok: true, datos: c.accessToken };
    this.renovando ??= this.pedirToken({ grant_type: 'refresh_token', refresh_token: c.refreshToken, client_id: c.clientId }).finally(() => {
      this.renovando = null;
    });
    return this.renovando;
  }

  // ---------- API ----------

  /** Petición a la API. Devuelve el JSON (o null si Spotify no manda cuerpo) y traduce los errores. */
  async pedir(metodo: 'GET' | 'PUT' | 'POST', ruta: string, cuerpo?: unknown): Promise<Resultado<Record<string, unknown> | null>> {
    for (let intento = 0; intento < 2; intento++) {
      const token = await this.token(intento > 0);
      if (!token.ok) return token;
      let respuesta;
      try {
        respuesta = await this.red(`${API}${ruta}`, {
          method: metodo,
          headers: {
            authorization: `Bearer ${token.datos}`,
            ...(cuerpo === undefined ? {} : { 'content-type': 'application/json' }),
          },
          ...(cuerpo === undefined ? {} : { body: JSON.stringify(cuerpo) }),
        });
      } catch {
        return { ok: false, error: 'No se puede hablar con Spotify: ¿hay internet?' };
      }
      const texto = await respuesta.text();
      if (respuesta.status === 401 && intento === 0) continue; // token caducado antes de tiempo: se renueva y se repite
      if (respuesta.status >= 200 && respuesta.status < 300) return { ok: true, datos: texto ? leerJson(texto) : null };
      return { ok: false, error: traducirError(respuesta.status, leerJson(texto), respuesta.headers.get('retry-after'), ruta) };
    }
    return { ok: false, error: 'La sesión de Spotify ya no vale: vuelve a conectar en Ajustes.' };
  }
}

function leerJson(texto: string): Record<string, unknown> {
  try {
    const v = JSON.parse(texto) as unknown;
    return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function traducirError(estado: number, cuerpo: Record<string, unknown>, reintentar: string | null, ruta: string): string {
  const error = cuerpo.error as { message?: unknown; reason?: unknown } | undefined;
  const motivo = typeof error?.reason === 'string' ? error.reason : '';
  if (motivo === 'NO_ACTIVE_DEVICE' || (estado === 404 && ruta.startsWith('/me/player'))) return 'No hay ningún Spotify abierto: abre la app de Spotify en el Mac.';
  if (motivo === 'PREMIUM_REQUIRED') return 'Spotify pide una cuenta Premium para controlar la reproducción.';
  if (estado === 404) return 'Spotify no tiene esa canción.';
  if (estado === 401) return 'La sesión de Spotify ya no vale: vuelve a conectar en Ajustes.';
  if (estado === 403 && typeof error?.message === 'string' && /scope/i.test(error.message)) {
    return 'A la conexión con Spotify le falta un permiso: pulsa «Volver a conectar» en Ajustes › Spotify.';
  }
  if (estado === 403) return 'Spotify no deja hacer eso con esta cuenta (¿está añadida como usuario en tu app de Spotify?).';
  if (estado === 429) return `Spotify pide esperar ${reintentar ?? 'unos'} segundos antes de seguir.`;
  const mensaje = typeof error?.message === 'string' ? `: ${error.message}` : '';
  return `Spotify respondió con un error ${estado}${mensaje}.`;
}
