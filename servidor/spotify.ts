import { execFile } from 'node:child_process';

/*
 * Mando de la app de Spotify del Mac. No usa la API web de Spotify (no hace falta cuenta de desarrollador,
 * claves ni inicio de sesión): habla con la app de escritorio por AppleScript, que Spotify soporta de serie.
 * El servidor corre en el propio Mac del DJ, así que puede hacerlo. La primera vez macOS pregunta si se permite
 * controlar Spotify (Ajustes del Sistema → Privacidad y seguridad → Automatización).
 */

export type Ejecutor = (script: string) => Promise<string>;

export const ejecutorOsascript: Ejecutor = (script) =>
  new Promise((resolve, reject) => {
    if (process.platform !== 'darwin') return reject(new Error('El mando de Spotify solo funciona en macOS.'));
    execFile('osascript', ['-e', script], { timeout: 6000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || error.message));
      else resolve(stdout.trim());
    });
  });

export type OrdenSpotify = 'reproducir' | 'pausar' | 'reanudar' | 'alternar' | 'siguiente' | 'anterior' | 'volumen';
export const ORDENES_SPOTIFY: readonly OrdenSpotify[] = ['reproducir', 'pausar', 'reanudar', 'alternar', 'siguiente', 'anterior', 'volumen'];

export interface EstadoSpotify {
  /** 'cerrado' si la app no está abierta. */
  estado: 'cerrado' | 'reproduciendo' | 'pausado' | 'parado';
  pista: string;
  volumen: number;
}

const PISTA = /\/track\/([A-Za-z0-9]{22})(?:[/?]|$)/;
/** Lo único que puede ir dentro del texto del script: la URI la construimos nosotros, pero se vuelve a comprobar. */
const URI_SEGURA = /^spotify:(track:[A-Za-z0-9]{22}|search:[A-Za-z0-9%._~!*'()-]{1,400})$/;

/** `spotify:track:ID` si el enlace de la canción es de una pista; si no, una búsqueda con título y artista. */
export function uriSpotify(c: { titulo: string; artista: string; enlace: string | null }): string {
  const id = c.enlace ? PISTA.exec(c.enlace)?.[1] : undefined;
  return id ? `spotify:track:${id}` : `spotify:search:${encodeURIComponent(`${c.titulo} ${c.artista}`.slice(0, 120))}`;
}

/** Traduce los fallos típicos de osascript a algo que el DJ pueda arreglar. */
function mensajeDeError(error: unknown): string {
  const texto = error instanceof Error ? error.message : String(error);
  if (/-1743|not allowed|no está autorizad/i.test(texto)) {
    return 'macOS no deja a La Ruleta controlar Spotify. Ve a Ajustes del Sistema → Privacidad y seguridad → Automatización y activa Spotify para la terminal o la app que arranca el juego.';
  }
  if (/-600|isn.t running|no se está ejecutando|Can.t get application|-10814|Unable to find application/i.test(texto)) {
    return 'No encuentro la app de Spotify. Ábrela en el Mac (y comprueba que está instalada).';
  }
  if (/timed out|ETIMEDOUT|killed/i.test(texto)) return 'Spotify no responde. Ábrelo y vuelve a intentarlo.';
  if (/solo funciona en macOS/.test(texto)) return texto;
  return 'No se pudo controlar Spotify.';
}

export class ControlSpotify {
  constructor(private readonly ejecutor: Ejecutor = ejecutorOsascript) {}

  async reproducir(c: { titulo: string; artista: string; enlace: string | null }): Promise<{ ok: true } | { ok: false; error: string }> {
    const uri = uriSpotify(c);
    if (!URI_SEGURA.test(uri)) return { ok: false, error: 'Esa canción no se puede abrir en Spotify.' };
    // Una pista concreta se reproduce al momento; una búsqueda solo se puede abrir para que el DJ elija.
    const script = uri.startsWith('spotify:track:')
      ? `tell application "Spotify" to play track "${uri}"`
      : `open location "${uri}"`;
    return this.lanzar(script);
  }

  async orden(orden: Exclude<OrdenSpotify, 'reproducir' | 'volumen'>): Promise<{ ok: true } | { ok: false; error: string }> {
    const instruccion = { pausar: 'pause', reanudar: 'play', alternar: 'playpause', siguiente: 'next track', anterior: 'previous track' }[orden];
    return this.lanzar(`tell application "Spotify" to ${instruccion}`);
  }

  async volumen(porcentaje: number): Promise<{ ok: true } | { ok: false; error: string }> {
    if (!Number.isInteger(porcentaje) || porcentaje < 0 || porcentaje > 100) return { ok: false, error: 'El volumen va de 0 a 100.' };
    return this.lanzar(`tell application "Spotify" to set sound volume to ${porcentaje}`);
  }

  /** No abre Spotify si está cerrado: solo lo consulta. */
  async estado(): Promise<{ ok: true; datos: EstadoSpotify } | { ok: false; error: string }> {
    const script = [
      'if application "Spotify" is running then',
      '  tell application "Spotify"',
      '    set e to player state as string',
      '    set v to sound volume',
      '    if e is "stopped" then return e & tab & "" & tab & v',
      '    return e & tab & (name of current track) & " · " & (artist of current track) & tab & v',
      '  end tell',
      'else',
      '  return "cerrado" & tab & "" & tab & "0"',
      'end if',
    ].join('\n');
    try {
      const [e = '', pista = '', v = '0'] = (await this.ejecutor(script)).split('\t');
      const estado = e === 'playing' ? 'reproduciendo' : e === 'paused' ? 'pausado' : e === 'cerrado' ? 'cerrado' : 'parado';
      return { ok: true, datos: { estado, pista: pista.slice(0, 200), volumen: Math.max(0, Math.min(100, Number(v) || 0)) } };
    } catch (error) {
      return { ok: false, error: mensajeDeError(error) };
    }
  }

  private async lanzar(script: string): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      await this.ejecutor(script);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: mensajeDeError(error) };
    }
  }
}
