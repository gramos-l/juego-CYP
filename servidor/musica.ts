import { readdirSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { claveDe } from './catalogo';

/*
 * Música propia: el DJ deja archivos de audio en la carpeta `musica` y se emparejan con las
 * canciones por el nombre del archivo: «Artista - Título.mp3» o «Título - Artista.mp3».
 * Nunca se sirve un archivo cuyo nombre no salga del listado de la propia carpeta.
 */

const TIPOS: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
};

export const tipoDeAudio = (nombre: string): string | null => TIPOS[extname(nombre).toLowerCase()] ?? null;

/** Archivos de audio de la carpeta (solo nivel superior, sin ocultos). */
export function listarAudios(carpeta: string): string[] {
  let nombres: string[];
  try {
    nombres = readdirSync(carpeta);
  } catch {
    return [];
  }
  return nombres
    .filter((n) => !n.startsWith('.') && tipoDeAudio(n) !== null && statSync(join(carpeta, n)).isFile())
    .sort((a, b) => a.localeCompare(b, 'es'));
}

/** Claves posibles de un archivo: cada forma de partir el nombre por « - », en los dos órdenes. */
export function clavesDeArchivo(nombre: string): string[] {
  const base = nombre.slice(0, nombre.length - extname(nombre).length);
  const partes = base.split(/\s+-\s+/);
  const claves: string[] = [];
  for (let i = 1; i < partes.length; i++) {
    const izquierda = partes.slice(0, i).join(' - ');
    const derecha = partes.slice(i).join(' - ');
    claves.push(claveDe(izquierda, derecha), claveDe(derecha, izquierda));
  }
  return claves;
}

export interface Emparejamiento {
  /** id de canción -> nombre de archivo */
  emparejadas: Map<number, string>;
  sinEmparejar: string[];
}

export function emparejar(archivos: readonly string[], canciones: ReadonlyArray<{ id: number; titulo: string; artista: string }>): Emparejamiento {
  // claveDe(titulo, artista) en una sola dirección; el archivo prueba las dos.
  const porClave = new Map<string, number>();
  for (const c of canciones) porClave.set(claveDe(c.titulo, c.artista), c.id);
  const emparejadas = new Map<number, string>();
  const sinEmparejar: string[] = [];
  for (const archivo of archivos) {
    const id = clavesDeArchivo(archivo).map((k) => porClave.get(k)).find((v) => v !== undefined);
    if (id === undefined || emparejadas.has(id)) sinEmparejar.push(archivo);
    else emparejadas.set(id, archivo);
  }
  return { emparejadas, sinEmparejar };
}

/** Ruta absoluta de un archivo de la carpeta, o null si ese nombre no está en el listado. */
export function rutaSegura(carpeta: string, nombre: unknown): string | null {
  if (typeof nombre !== 'string') return null;
  return listarAudios(carpeta).includes(nombre) ? join(carpeta, nombre) : null;
}
