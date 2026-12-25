import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** Carpeta de datos fuera del repositorio. */
export function carpetaDatos(): string {
  return join(homedir(), 'Library', 'Application Support', 'La Ruleta');
}

/**
 * Migraciones con versión. Cada elemento lleva de la versión N a la N+1.
 * Nunca se edita una ya publicada: se añade otra al final.
 */
export const MIGRACIONES: readonly string[] = [
  `
  CREATE TABLE partidas (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    creada    TEXT    NOT NULL,
    equipos   TEXT    NOT NULL,
    canciones TEXT    NOT NULL,
    config    TEXT    NOT NULL
  );
  CREATE TABLE acciones (
    partida_id INTEGER NOT NULL REFERENCES partidas(id) ON DELETE CASCADE,
    n          INTEGER NOT NULL,
    id_cliente TEXT    NOT NULL,
    tipo       TEXT    NOT NULL CHECK (tipo IN ('accion', 'deshacer')),
    accion     TEXT    NOT NULL,
    semilla    INTEGER NOT NULL,
    PRIMARY KEY (partida_id, n),
    UNIQUE (partida_id, id_cliente)
  );
  `,
  `
  ALTER TABLE partidas ADD COLUMN codigo TEXT NOT NULL DEFAULT '';
  ALTER TABLE partidas ADD COLUMN entrada_abierta INTEGER NOT NULL DEFAULT 1;
  CREATE TABLE jugadores (
    partida_id INTEGER NOT NULL REFERENCES partidas(id) ON DELETE CASCADE,
    id         TEXT    NOT NULL,
    nombre     TEXT    NOT NULL,
    equipo_id  TEXT    NOT NULL,
    con_movil  INTEGER NOT NULL DEFAULT 1,
    creado     TEXT    NOT NULL,
    PRIMARY KEY (partida_id, id)
  );
  `,
  `
  CREATE TABLE canciones (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    titulo  TEXT    NOT NULL,
    artista TEXT    NOT NULL,
    anio    INTEGER NOT NULL CHECK (anio BETWEEN 1900 AND 2100),
    enlace  TEXT,
    audio   TEXT,
    activa  INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0, 1)),
    clave   TEXT    NOT NULL UNIQUE
  );
  `,
  `
  CREATE TABLE boda (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    partida_id INTEGER REFERENCES partidas(id) ON DELETE SET NULL,
    jugador_id TEXT,
    quien      TEXT    NOT NULL,
    titulo     TEXT    NOT NULL,
    artista    TEXT    NOT NULL,
    origen     TEXT    NOT NULL CHECK (origen IN ('ganador', 'apuntada')),
    clave      TEXT    NOT NULL,
    creada     TEXT    NOT NULL
  );
  CREATE UNIQUE INDEX boda_por_jugador ON boda (partida_id, jugador_id) WHERE jugador_id IS NOT NULL;
  CREATE UNIQUE INDEX boda_por_cancion ON boda (clave);
  `,
  `
  -- Identificador público de cada persona (para su foto) distinto del privado del móvil, y versión de la foto.
  ALTER TABLE jugadores ADD COLUMN publico TEXT;
  ALTER TABLE jugadores ADD COLUMN foto INTEGER NOT NULL DEFAULT 0;
  UPDATE jugadores SET publico = lower(hex(randomblob(8)));
  `,
  `
  -- La pista exacta de Spotify de cada canción. «huella» guarda título, artista y enlace al emparejar:
  -- si la canción se edita, la pista se vuelve a buscar.
  CREATE TABLE spotify_pistas (
    cancion_id INTEGER PRIMARY KEY REFERENCES canciones(id) ON DELETE CASCADE,
    huella     TEXT    NOT NULL,
    estado     TEXT    NOT NULL CHECK (estado IN ('ok', 'manual', 'no-encontrada')),
    uri        TEXT,
    titulo     TEXT,
    artista    TEXT,
    comprobada TEXT    NOT NULL
  );
  `,
  `
  -- Años desde el 1000 (música clásica: Pachelbel, 1680). SQLite no deja cambiar un CHECK: se rehace la tabla.
  -- Las pistas de Spotify se apartan antes, porque borrar «canciones» con las claves ajenas activas las borraría.
  CREATE TEMP TABLE pistas_copia AS SELECT * FROM spotify_pistas;
  DROP TABLE spotify_pistas;
  CREATE TABLE canciones_nueva (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    titulo  TEXT    NOT NULL,
    artista TEXT    NOT NULL,
    anio    INTEGER NOT NULL CHECK (anio BETWEEN 1000 AND 2100),
    enlace  TEXT,
    audio   TEXT,
    activa  INTEGER NOT NULL DEFAULT 1 CHECK (activa IN (0, 1)),
    clave   TEXT    NOT NULL UNIQUE
  );
  INSERT INTO canciones_nueva (id, titulo, artista, anio, enlace, audio, activa, clave)
    SELECT id, titulo, artista, anio, enlace, audio, activa, clave FROM canciones;
  DROP TABLE canciones;
  ALTER TABLE canciones_nueva RENAME TO canciones;
  CREATE TABLE spotify_pistas (
    cancion_id INTEGER PRIMARY KEY REFERENCES canciones(id) ON DELETE CASCADE,
    huella     TEXT    NOT NULL,
    estado     TEXT    NOT NULL CHECK (estado IN ('ok', 'manual', 'no-encontrada')),
    uri        TEXT,
    titulo     TEXT,
    artista    TEXT,
    comprobada TEXT    NOT NULL
  );
  INSERT INTO spotify_pistas SELECT * FROM pistas_copia;
  DROP TABLE pistas_copia;
  `,
];

export const VERSION_ESQUEMA = MIGRACIONES.length;

export interface OpcionesAbrir {
  /** Se llama antes de migrar una base ya existente, para guardar una copia. */
  copiaPrevia?: (db: DatabaseSync, versionActual: number) => void;
}

/** Abre (o crea) la base de datos y la deja en la última versión del esquema. */
export function abrirBd(ruta: string, opciones: OpcionesAbrir = {}): DatabaseSync {
  if (ruta !== ':memory:') mkdirSync(dirname(ruta), { recursive: true });
  const db = new DatabaseSync(ruta);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = FULL;');

  const actual = versionDe(db);
  if (actual > VERSION_ESQUEMA) {
    db.close();
    throw new Error(`La base de datos es de una versión más nueva (${actual}) que esta aplicación (${VERSION_ESQUEMA}).`);
  }
  if (actual > 0 && actual < VERSION_ESQUEMA) opciones.copiaPrevia?.(db, actual);

  for (let version = actual; version < VERSION_ESQUEMA; version++) {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(MIGRACIONES[version] as string);
      db.exec(`PRAGMA user_version = ${version + 1}`);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return db;
}

export function versionDe(db: DatabaseSync): number {
  const fila = db.prepare('PRAGMA user_version').get() as { user_version: number };
  return fila.user_version;
}

/** Ejecuta `trabajo` dentro de una transacción: o se guarda todo o nada. */
export function enTransaccion<T>(db: DatabaseSync, trabajo: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const resultado = trabajo();
    db.exec('COMMIT');
    return resultado;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
