import type { Cancion } from './tipos';

/**
 * ¿Es correcto colocar una canción de ese año en el hueco `indice`?
 * El hueco 0 es antes de la primera canción y `linea.length` es después de la última.
 * Se acepta el año igual al vecino (mayor o igual que el anterior, menor o igual que el siguiente).
 */
export function huecoCorrecto(linea: readonly Cancion[], indice: number, anio: number): boolean {
  if (!Number.isInteger(indice) || indice < 0 || indice > linea.length) return false;
  const anterior = linea[indice - 1];
  const siguiente = linea[indice];
  const despuesDelAnterior = anterior === undefined || anterior.anio <= anio;
  const antesDelSiguiente = siguiente === undefined || anio <= siguiente.anio;
  return despuesDelAnterior && antesDelSiguiente;
}

/** Inserta la canción en el hueco indicado sin modificar la línea original. */
export function insertarEnHueco(linea: readonly Cancion[], indice: number, cancion: Cancion): Cancion[] {
  return [...linea.slice(0, indice), cancion, ...linea.slice(indice)];
}

/** Inserta la canción en su posición natural por año (tras las de igual año). */
export function insertarOrdenada(linea: readonly Cancion[], cancion: Cancion): Cancion[] {
  let indice = linea.length;
  while (indice > 0 && (linea[indice - 1] as Cancion).anio > cancion.anio) indice--;
  return insertarEnHueco(linea, indice, cancion);
}

/** 1985 -> 1980, 2003 -> 2000. */
export function decadaDe(anio: number): number {
  return Math.floor(anio / 10) * 10;
}
