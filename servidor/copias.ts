import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { abrirBd } from './bd';

/** Copias que se conservan: las 10 más recientes. */
export const COPIAS_A_CONSERVAR = 10;

const PATRON = /^ruleta-.*\.sqlite$/;

function marcaDeTiempo(ahora: Date): string {
  // 2026-12-22T18:30:05.123Z -> 20261222-183005-123 (el orden alfabético es el cronológico)
  return ahora.toISOString().replace(/[-:]/g, '').replace('T', '-').replace('.', '-').replace('Z', '');
}

/** Lista las copias, de la más reciente a la más antigua. */
export function listarCopias(carpeta: string): string[] {
  if (!existsSync(carpeta)) return [];
  return readdirSync(carpeta)
    .filter((nombre) => PATRON.test(nombre))
    .sort()
    .reverse()
    .map((nombre) => join(carpeta, nombre));
}

/**
 * Copia la base con el mecanismo de copia de SQLite, que es coherente aunque la base
 * esté en uso (a diferencia de copiar el archivo). Después poda las más antiguas.
 */
export async function crearCopia(
  db: DatabaseSync,
  carpeta: string,
  etiqueta = '',
  ahora: Date = new Date(),
): Promise<string> {
  mkdirSync(carpeta, { recursive: true });
  const sufijo = etiqueta ? `-${etiqueta}` : '';
  const destino = join(carpeta, `ruleta-${marcaDeTiempo(ahora)}${sufijo}.sqlite`);
  await backup(db, destino);
  for (const vieja of listarCopias(carpeta).slice(COPIAS_A_CONSERVAR)) rmSync(vieja);
  return destino;
}

/**
 * Copia síncrona con `VACUUM INTO` (coherente también con la base en uso). Se usa antes de
 * migrar, donde no se puede esperar a una promesa. Devuelve la ruta de la copia.
 */
export function crearCopiaSincrona(db: DatabaseSync, carpeta: string, etiqueta: string, ahora: Date = new Date()): string {
  mkdirSync(carpeta, { recursive: true });
  const destino = join(carpeta, `ruleta-${marcaDeTiempo(ahora)}-${etiqueta}.sqlite`);
  db.prepare('VACUUM INTO ?').run(destino);
  for (const vieja of listarCopias(carpeta).slice(COPIAS_A_CONSERVAR)) rmSync(vieja);
  return destino;
}

/** Abre la base y, si hay que migrarla, guarda antes una copia. */
export function abrirBdConCopias(ruta: string, carpetaCopias: string): DatabaseSync {
  return abrirBd(ruta, {
    copiaPrevia: (db, version) => {
      crearCopiaSincrona(db, carpetaCopias, `antes-de-migrar-v${version}`);
    },
  });
}

/**
 * Restaura una copia sobre la base. La base no puede estar abierta: antes de sobrescribirla
 * se guarda una copia del estado actual (etiqueta `antes-de-restaurar`).
 * Devuelve la ruta de esa copia de seguridad previa, o null si la base aún no existía.
 */
export async function restaurarCopia(copia: string, rutaBd: string, carpetaCopias: string): Promise<string | null> {
  if (!existsSync(copia)) throw new Error(`No existe la copia ${copia}.`);
  // Se comprueba que la copia sea una base válida antes de tocar nada.
  const origen = new DatabaseSync(copia, { readOnly: true });
  try {
    origen.prepare('SELECT COUNT(*) FROM partidas').get();
  } catch {
    origen.close();
    throw new Error('El archivo no es una copia válida de La Ruleta.');
  }

  let previa: string | null = null;
  if (existsSync(rutaBd)) {
    const actual = abrirBd(rutaBd);
    try {
      previa = await crearCopia(actual, carpetaCopias, 'antes-de-restaurar');
    } finally {
      actual.close();
    }
    for (const extra of ['-wal', '-shm']) rmSync(rutaBd + extra, { force: true });
  }
  try {
    await backup(origen, rutaBd);
  } finally {
    origen.close();
  }
  return previa;
}
