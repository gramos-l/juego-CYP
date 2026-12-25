import type { DatabaseSync } from 'node:sqlite';
import type { Cancion } from '../juego';
import { enTransaccion } from './bd';
import {
  ANIO_MAXIMO,
  ANIO_MINIMO,
  MAX_LARGO_TEXTO,
  claveDe,
  clasificar,
  enlaceValido,
  exportarCsv,
  exportarTexto,
  leerTexto,
  limpiarTexto,
  normalizar,
  type CancionNueva,
  type ErrorLinea,
} from './catalogo';

export interface CancionGuardada extends CancionNueva {
  id: number;
  activa: boolean;
  /** Ruta de un audio propio emparejado, si lo hay. */
  audio: string | null;
}

interface Fila {
  id: number;
  titulo: string;
  artista: string;
  anio: number;
  enlace: string | null;
  audio: string | null;
  activa: number;
}

type Resultado<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const aGuardada = (f: Fila): CancionGuardada => ({
  id: f.id,
  titulo: f.titulo,
  artista: f.artista,
  anio: f.anio,
  enlace: f.enlace,
  audio: f.audio,
  activa: f.activa === 1,
});

export interface Previsualizacion {
  nuevas: Array<CancionNueva & { linea: number }>;
  duplicadas: Array<{ fila: CancionNueva & { linea: number }; motivo: 'ya-existe' | 'repetida-en-la-entrada' }>;
  errores: ErrorLinea[];
}

/** Valida los campos de una canción escrita a mano (alta o edición). */
function validarCampos(c: { titulo: unknown; artista: unknown; anio: unknown; enlace: unknown }): Resultado<{ cancion: CancionNueva }> {
  if (typeof c.titulo !== 'string' || typeof c.artista !== 'string') return { ok: false, error: 'El título y el artista son obligatorios.' };
  const titulo = limpiarTexto(c.titulo);
  const artista = limpiarTexto(c.artista);
  if (titulo === '' || artista === '') return { ok: false, error: 'El título y el artista son obligatorios.' };
  if ([...titulo].length > MAX_LARGO_TEXTO || [...artista].length > MAX_LARGO_TEXTO) {
    return { ok: false, error: `El título y el artista pueden tener como máximo ${MAX_LARGO_TEXTO} caracteres.` };
  }
  if (normalizar(titulo) === '' || normalizar(artista) === '') return { ok: false, error: 'El título y el artista necesitan letras o cifras.' };
  const anio = typeof c.anio === 'string' && /^\d{4}$/.test(c.anio.trim()) ? Number(c.anio) : c.anio;
  if (typeof anio !== 'number' || !Number.isInteger(anio) || anio < ANIO_MINIMO || anio > ANIO_MAXIMO) {
    return { ok: false, error: `El año debe estar entre ${ANIO_MINIMO} y ${ANIO_MAXIMO}.` };
  }
  let enlace: string | null = null;
  if (c.enlace !== undefined && c.enlace !== null && c.enlace !== '') {
    if (typeof c.enlace !== 'string' || !enlaceValido(c.enlace.trim())) {
      return { ok: false, error: 'El enlace debe ser de Spotify (https://open.spotify.com/track/…).' };
    }
    enlace = c.enlace.trim();
  }
  return { ok: true, cancion: { titulo, artista, anio, enlace } };
}

export class Catalogo {
  constructor(private readonly db: DatabaseSync) {}

  contar(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM canciones').get() as { n: number }).n;
  }

  /** Busca por título, artista o año, sin tildes ni mayúsculas. */
  listar(buscar = ''): CancionGuardada[] {
    const filas = this.db.prepare('SELECT id, titulo, artista, anio, enlace, audio, activa FROM canciones ORDER BY anio, titulo, id').all() as unknown as Fila[];
    const consulta = normalizar(buscar);
    const todas = filas.map(aGuardada);
    if (consulta === '') return todas;
    return todas.filter((c) => normalizar(`${c.titulo}${c.artista}${c.anio}`).includes(consulta));
  }

  obtener(id: number): CancionGuardada | null {
    const f = this.db.prepare('SELECT id, titulo, artista, anio, enlace, audio, activa FROM canciones WHERE id = ?').get(id) as Fila | undefined;
    return f ? aGuardada(f) : null;
  }

  private claves(excluirId?: number): Set<string> {
    const filas = this.db.prepare('SELECT id, clave FROM canciones').all() as unknown as Array<{ id: number; clave: string }>;
    return new Set(filas.filter((f) => f.id !== excluirId).map((f) => f.clave));
  }

  anadir(datos: { titulo: unknown; artista: unknown; anio: unknown; enlace?: unknown }): Resultado<{ cancion: CancionGuardada }> {
    const v = validarCampos({ enlace: null, ...datos });
    if (!v.ok) return v;
    const clave = claveDe(v.cancion.titulo, v.cancion.artista);
    if (this.claves().has(clave)) return { ok: false, error: 'Esa canción ya está en la lista.' };
    const r = this.db
      .prepare('INSERT INTO canciones (titulo, artista, anio, enlace, clave) VALUES (?, ?, ?, ?, ?)')
      .run(v.cancion.titulo, v.cancion.artista, v.cancion.anio, v.cancion.enlace, clave);
    return { ok: true, cancion: this.obtener(Number(r.lastInsertRowid)) as CancionGuardada };
  }

  editar(id: number, datos: { titulo: unknown; artista: unknown; anio: unknown; enlace?: unknown }): Resultado<{ cancion: CancionGuardada }> {
    if (!this.obtener(id)) return { ok: false, error: 'Esa canción no existe.' };
    const v = validarCampos({ enlace: null, ...datos });
    if (!v.ok) return v;
    const clave = claveDe(v.cancion.titulo, v.cancion.artista);
    if (this.claves(id).has(clave)) return { ok: false, error: 'Ya hay otra canción igual en la lista.' };
    this.db
      .prepare('UPDATE canciones SET titulo = ?, artista = ?, anio = ?, enlace = ?, clave = ? WHERE id = ?')
      .run(v.cancion.titulo, v.cancion.artista, v.cancion.anio, v.cancion.enlace, clave, id);
    return { ok: true, cancion: this.obtener(id) as CancionGuardada };
  }

  activar(id: number, activa: boolean): boolean {
    return Number(this.db.prepare('UPDATE canciones SET activa = ? WHERE id = ?').run(activa ? 1 : 0, id).changes) > 0;
  }

  borrar(id: number): boolean {
    return Number(this.db.prepare('DELETE FROM canciones WHERE id = ?').run(id).changes) > 0;
  }

  /** Muestra qué pasaría al importar, sin tocar nada. */
  previsualizar(texto: string): Previsualizacion {
    const { filas, errores } = leerTexto(texto);
    const { nuevas, duplicadas } = clasificar(filas, this.claves());
    return { nuevas, duplicadas, errores };
  }

  /** Importa las nuevas; las repetidas y las líneas con error se descartan y se cuentan. */
  importar(texto: string): { anadidas: number; duplicadas: number; errores: ErrorLinea[] } {
    const { nuevas, duplicadas, errores } = this.previsualizar(texto);
    enTransaccion(this.db, () => {
      const insertar = this.db.prepare('INSERT INTO canciones (titulo, artista, anio, enlace, clave) VALUES (?, ?, ?, ?, ?)');
      for (const c of nuevas) insertar.run(c.titulo, c.artista, c.anio, c.enlace, claveDe(c.titulo, c.artista));
    });
    return { anadidas: nuevas.length, duplicadas: duplicadas.length, errores };
  }

  /** Carga la lista inicial solo si el catálogo está vacío. Devuelve cuántas añadió. */
  sembrarSiVacio(texto: string): number {
    return this.contar() === 0 ? this.importar(texto).anadidas : 0;
  }

  exportar(formato: 'csv' | 'texto'): string {
    const todas = this.listar();
    return formato === 'csv' ? exportarCsv(todas) : exportarTexto(todas);
  }

  /**
   * Canciones activas con el formato que usa el motor (sin enlaces: no viajan por las vistas). Con
   * `tambienDesactivadas`, la lista entera: solo para la partida en espera que se crea al arrancar.
   */
  paraPartida({ tambienDesactivadas = false } = {}): Cancion[] {
    return this.listar()
      .filter((c) => tambienDesactivadas || c.activa)
      .map((c) => ({ id: `c${c.id}`, titulo: c.titulo, artista: c.artista, anio: c.anio, preferida: c.enlace !== null || c.audio !== null }));
  }

  /** URL que abrirá Control en Spotify. La construye el servidor, nunca el navegador. */
  /**
   * Fija qué archivo de música propia tiene cada canción. Las canciones cuyo archivo ya no está
   * quedan sin audio, para que la partida no cuente con él ni lo sirva.
   */
  fijarAudios(emparejadas: ReadonlyMap<number, string>): void {
    enTransaccion(this.db, () => {
      this.db.prepare('UPDATE canciones SET audio = NULL WHERE audio IS NOT NULL').run();
      const poner = this.db.prepare('UPDATE canciones SET audio = ? WHERE id = ?');
      for (const [id, archivo] of emparejadas) poner.run(archivo, id);
    });
  }
}
