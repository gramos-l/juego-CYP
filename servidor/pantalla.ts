import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { MensajePantalla } from './juego';

/*
 * Ajustes de la Pantalla que no son de la partida: el formato y la llave para abrirla desde otro aparato.
 *
 * La Pantalla puede verse en la tele (una ventana del Mac) o en un iPad por la wifi. El iPad entra por el
 * puerto de los jugadores, así que necesita una llave: sin ella, cualquiera conectado a la wifi podría abrir
 * /pantalla y leer el código de la sala sin estar en la fiesta. La llave es aleatoria en cada arranque y solo
 * la enseña Control (en un QR), que solo existe en el propio Mac.
 */

/** «auto» elige por la forma de la pantalla: alargada (16:9) es tele, más cuadrada (4:3) es iPad. */
export type FormatoPantalla = 'auto' | 'tele' | 'ipad';
export const FORMATOS_PANTALLA: readonly FormatoPantalla[] = ['auto', 'tele', 'ipad'];

export type MensajePantallaConFormato = MensajePantalla & { formato: FormatoPantalla };

export class AjustesPantalla {
  /** Vive en memoria: al reiniciar vuelve a «auto», que ya acierta con la forma de la pantalla. */
  formato: FormatoPantalla = 'auto';
  readonly llave: string;

  constructor(llave: string = randomBytes(16).toString('hex')) {
    this.llave = llave;
  }

  elegir(formato: unknown): { ok: true } | { ok: false; error: string } {
    if (!FORMATOS_PANTALLA.includes(formato as FormatoPantalla)) return { ok: false, error: 'Formato no válido.' };
    this.formato = formato as FormatoPantalla;
    return { ok: true };
  }

  /** Comparación en tiempo constante: no se puede adivinar la llave midiendo cuánto tarda en fallar. */
  llaveValida(recibida: unknown): boolean {
    if (typeof recibida !== 'string') return false;
    const a = Buffer.from(recibida);
    const b = Buffer.from(this.llave);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
