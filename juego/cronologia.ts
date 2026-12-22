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

/** 1985 -> 1980, 2003 -> 2000. */
export function decadaDe(anio: number): number {
  return Math.floor(anio / 10) * 10;
}
