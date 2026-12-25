import type { Cancion } from './tipos';

/** En la prueba de Cronología se ordenan siempre tres canciones. */
export const CANCIONES_POR_ORDEN = 3;

/**
 * ¿Está bien el orden propuesto (de la más antigua a la más nueva)?
 * `ids` tiene que ser una combinación exacta de las canciones del trío. Si dos canciones son del mismo
 * año, cualquier orden entre ellas vale: solo cuenta que los años no bajen.
 * Devuelve `null` si la propuesta no corresponde a esas canciones (faltan, sobran o se repiten).
 */
export function ordenCorrecto(trio: readonly Cancion[], ids: readonly string[]): boolean | null {
  if (ids.length !== trio.length || new Set(ids).size !== ids.length) return null;
  const ordenadas: Cancion[] = [];
  for (const id of ids) {
    const cancion = trio.find((c) => c.id === id);
    if (cancion === undefined) return null;
    ordenadas.push(cancion);
  }
  return ordenadas.every((c, i) => i === 0 || (ordenadas[i - 1] as Cancion).anio <= c.anio);
}

/** Las canciones de más antigua a más nueva (a igual año, se respeta el orden dado). */
export function porAnio(canciones: readonly Cancion[]): Cancion[] {
  return [...canciones].sort((a, b) => a.anio - b.anio);
}

/** Décadas que se pueden contestar en la prueba de Década: los botones van de los 50 a los 2020. */
export const DECADA_MINIMA = 1950;
export const DECADA_MAXIMA = 2020;

/** Si la canción se puede usar en la prueba de Década (una de 1783 no tendría botón). */
export function tieneDecadaJugable(anio: number): boolean {
  const d = decadaDe(anio);
  return d >= DECADA_MINIMA && d <= DECADA_MAXIMA;
}

/** 1985 -> 1980, 2003 -> 2000. */
export function decadaDe(anio: number): number {
  return Math.floor(anio / 10) * 10;
}
