import { randomBytes, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { barajar, type Azar } from '../juego';
import { enTransaccion } from './bd';

export const MAX_JUGADORES_POR_EQUIPO = 10;
export const MAX_LARGO_NOMBRE = 30;
export const MAX_JUGADORES = 80;
/** Valor de `equipoId` de quien está en la lista pero aún no tiene equipo. */
export const SIN_EQUIPO = '';

export interface Jugador {
  id: string;
  nombre: string;
  equipoId: string;
  /** true cuando un móvil ha elegido a esta persona. */
  conMovil: boolean;
  /** Identificador que sí puede salir en pantalla (por ejemplo, en la URL de la foto). */
  publico: string;
  /** 0 = sin foto; cada foto nueva sube el número para saltarse la caché. */
  foto: number;
}

export type Resultado<T> = ({ ok: true } & T) | { ok: false; error: string };

interface FilaJugador {
  id: string;
  nombre: string;
  equipo_id: string;
  con_movil: number;
  publico: string;
  foto: number;
}

/** El identificador que guarda cada móvil para volver a entrar. */
const ID_VALIDO = /^[A-Za-z0-9_-]{8,64}$/;

/** Quita caracteres de control, junta espacios y recorta. Devuelve null si queda vacío o largo. */
export function limpiarNombre(texto: unknown): string | null {
  if (typeof texto !== 'string') return null;
  const limpio = texto
    .normalize('NFC')
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (limpio.length === 0 || [...limpio].length > MAX_LARGO_NOMBRE) return null;
  return limpio;
}

/** Para comparar nombres sin fijarse en tildes ni mayúsculas. */
const claveDeNombre = (nombre: string): string => nombre.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const aJugador = (f: FilaJugador): Jugador => ({
  id: f.id,
  nombre: f.nombre,
  equipoId: f.equipo_id,
  conMovil: f.con_movil === 1,
  publico: f.publico,
  foto: f.foto,
});

const COLUMNAS = 'id, nombre, equipo_id, con_movil, publico, foto';

/** La lista de jugadores de una partida, que solo cambia el DJ, y la puerta de entrada. El texto se guarda tal cual: se escapa al mostrarlo. */
export class Sala {
  constructor(
    private readonly db: DatabaseSync,
    private readonly partidaId: number,
    private readonly equipoIds: readonly string[],
  ) {}

  listar(): Jugador[] {
    const filas = this.db
      .prepare(`SELECT ${COLUMNAS} FROM jugadores WHERE partida_id = ? ORDER BY rowid`)
      .all(this.partidaId) as unknown as FilaJugador[];
    return filas.map(aJugador);
  }

  obtener(jugadorId: string): Jugador | null {
    const fila = this.db
      .prepare(`SELECT ${COLUMNAS} FROM jugadores WHERE partida_id = ? AND id = ?`)
      .get(this.partidaId, jugadorId) as FilaJugador | undefined;
    return fila ? aJugador(fila) : null;
  }

  entradaAbierta(): boolean {
    const fila = this.db.prepare('SELECT entrada_abierta FROM partidas WHERE id = ?').get(this.partidaId) as
      | { entrada_abierta: number }
      | undefined;
    return fila?.entrada_abierta === 1;
  }

  fijarEntrada(abierta: boolean): void {
    this.db.prepare('UPDATE partidas SET entrada_abierta = ? WHERE id = ?').run(abierta ? 1 : 0, this.partidaId);
  }

  private ocupacion(equipoId: string): number {
    const fila = this.db
      .prepare('SELECT COUNT(*) AS n FROM jugadores WHERE partida_id = ? AND equipo_id = ?')
      .get(this.partidaId, equipoId) as { n: number };
    return fila.n;
  }

  private validarEquipo(equipoId: string): string | null {
    if (equipoId === SIN_EQUIPO) return null;
    if (!this.equipoIds.includes(equipoId)) return 'Ese equipo no existe.';
    if (this.ocupacion(equipoId) >= MAX_JUGADORES_POR_EQUIPO) {
      return `El equipo está completo (máximo ${MAX_JUGADORES_POR_EQUIPO} personas).`;
    }
    return null;
  }

  /**
   * Un móvil elige quién es en la lista del DJ (como al abrir un grupo de Tricount). No puede crear
   * personas: solo ocupar una libre. Si ese móvil ya está dentro (recarga, wifi perdida, móvil
   * bloqueado) devuelve a la misma persona, aunque la entrada esté cerrada.
   */
  elegir(movilId: string, publico: unknown): Resultado<{ jugador: Jugador; nuevo: boolean }> {
    if (!ID_VALIDO.test(movilId)) return { ok: false, error: 'Identificador no válido.' };
    return enTransaccion(this.db, () => {
      const existente = this.obtener(movilId);
      if (existente) return { ok: true as const, jugador: existente, nuevo: false };

      if (!this.entradaAbierta()) return { ok: false as const, error: 'La entrada está cerrada.' };
      const persona = this.listar().find((j) => j.publico === publico);
      if (!persona) return { ok: false as const, error: 'Ese nombre ya no está en la lista.' };
      if (persona.conMovil) return { ok: false as const, error: 'Ese nombre ya lo ha elegido otro móvil.' };
      this.reasignar(persona.id, movilId, true);
      return { ok: true as const, jugador: this.obtener(movilId) as Jugador, nuevo: true };
    });
  }

  /** Suelta el móvil de una persona: sigue en la lista, en su equipo y con su foto, y otro móvil puede elegirla. */
  liberar(jugadorId: string): boolean {
    const j = this.obtener(jugadorId);
    if (!j) return false;
    if (j.conMovil) this.reasignar(jugadorId, randomUUID(), false);
    return true;
  }

  private reasignar(idAntes: string, idNuevo: string, conMovil: boolean): void {
    this.db
      .prepare('UPDATE jugadores SET id = ?, con_movil = ? WHERE partida_id = ? AND id = ?')
      .run(idNuevo, conMovil ? 1 : 0, this.partidaId, idAntes);
    // Si ya había elegido canción para la boda, sigue siendo suya.
    this.db.prepare('UPDATE boda SET jugador_id = ? WHERE partida_id = ? AND jugador_id = ?').run(idNuevo, this.partidaId, idAntes);
  }

  private errorDeNombre(limpio: string | null, salvo?: string): string | null {
    if (limpio === null) return `El nombre debe tener entre 1 y ${MAX_LARGO_NOMBRE} caracteres.`;
    const clave = claveDeNombre(limpio);
    const repetido = this.listar().some((j) => j.id !== salvo && claveDeNombre(j.nombre) === clave);
    return repetido ? `Ya hay alguien que se llama ${limpio}. Añade un apellido para distinguirlos.` : null;
  }

  /** El DJ añade una persona a la lista. Sin equipo si no se indica: los equipos se pueden hacer después. */
  anadir(nombre: unknown, equipoId: string = SIN_EQUIPO): Resultado<{ jugador: Jugador }> {
    const limpio = limpiarNombre(nombre);
    return enTransaccion(this.db, () => {
      const error = this.errorDeNombre(limpio) ?? this.validarEquipo(equipoId);
      if (error) return { ok: false as const, error };
      if (this.listar().length >= MAX_JUGADORES) return { ok: false as const, error: `Como máximo ${MAX_JUGADORES} jugadores.` };
      const id = randomUUID();
      this.insertar(id, limpio as string, equipoId);
      return { ok: true as const, jugador: this.obtener(id) as Jugador };
    });
  }

  /** Varios nombres de golpe, uno por línea (o separados por comas). Dice cuáles no han entrado y por qué. */
  anadirVarios(texto: string): { anadidos: number; errores: string[] } {
    const errores: string[] = [];
    let anadidos = 0;
    for (const nombre of texto.split(/[\n,;]/).map((n) => n.trim()).filter(Boolean)) {
      const r = this.anadir(nombre);
      if (r.ok) anadidos++;
      else errores.push(`${nombre.slice(0, MAX_LARGO_NOMBRE)}: ${r.error}`);
    }
    return { anadidos, errores };
  }

  /** Trae la lista de otra partida: nombres, fotos y, si existe, el mismo equipo. Los móviles vuelven a elegir. */
  copiarDe(otra: Sala): void {
    enTransaccion(this.db, () => {
      for (const j of otra.listar()) {
        this.insertar(randomUUID(), j.nombre, this.equipoIds.includes(j.equipoId) ? j.equipoId : SIN_EQUIPO, j.publico, j.foto);
      }
    });
  }

  /** Deja a todo el mundo sin equipo. */
  deshacerEquipos(): void {
    this.db.prepare('UPDATE jugadores SET equipo_id = ? WHERE partida_id = ?').run(SIN_EQUIPO, this.partidaId);
  }

  cambiarEquipo(jugadorId: string, equipoId: string): Resultado<{ jugador: Jugador }> {
    return enTransaccion(this.db, () => {
      const actual = this.obtener(jugadorId);
      if (!actual) return { ok: false as const, error: 'Esa persona no existe.' };
      if (actual.equipoId === equipoId) return { ok: true as const, jugador: actual };
      const errorEquipo = this.validarEquipo(equipoId);
      if (errorEquipo) return { ok: false as const, error: errorEquipo };
      this.db
        .prepare('UPDATE jugadores SET equipo_id = ? WHERE partida_id = ? AND id = ?')
        .run(equipoId, this.partidaId, jugadorId);
      return { ok: true as const, jugador: { ...actual, equipoId } };
    });
  }

  renombrar(jugadorId: string, nombre: unknown): Resultado<{ jugador: Jugador }> {
    const limpio = limpiarNombre(nombre);
    const actual = this.obtener(jugadorId);
    if (!actual) return { ok: false, error: 'Esa persona no existe.' };
    const error = this.errorDeNombre(limpio, jugadorId);
    if (error || limpio === null) return { ok: false, error: error as string };
    this.db.prepare('UPDATE jugadores SET nombre = ? WHERE partida_id = ? AND id = ?').run(limpio, this.partidaId, jugadorId);
    return { ok: true, jugador: { ...actual, nombre: limpio } };
  }

  quitar(jugadorId: string): boolean {
    const r = this.db.prepare('DELETE FROM jugadores WHERE partida_id = ? AND id = ?').run(this.partidaId, jugadorId);
    return Number(r.changes) > 0;
  }

  /** Reparte a todos al azar y de forma equilibrada: los equipos no se diferencian en más de uno. */
  repartirAlAzar(azar: Azar): Jugador[] {
    return enTransaccion(this.db, () => {
      const personas = barajar(this.listar(), azar);
      const equipos = barajar(this.equipoIds, azar);
      if (personas.length > equipos.length * MAX_JUGADORES_POR_EQUIPO) {
        throw new Error('Hay más gente de la que caben en los equipos.');
      }
      const actualizar = this.db.prepare('UPDATE jugadores SET equipo_id = ? WHERE partida_id = ? AND id = ?');
      personas.forEach((p, i) => actualizar.run(equipos[i % equipos.length] as string, this.partidaId, p.id));
      return this.listar();
    });
  }

  private insertar(id: string, nombre: string, equipoId: string, publico = randomBytes(8).toString('hex'), foto = 0): void {
    this.db
      .prepare('INSERT INTO jugadores (partida_id, id, nombre, equipo_id, con_movil, creado, publico, foto) VALUES (?, ?, ?, ?, 0, ?, ?, ?)')
      .run(this.partidaId, id, nombre, equipoId, new Date().toISOString(), publico, foto);
  }

  /** Anota que esta persona tiene una foto nueva y devuelve su identificador público y versión. */
  ponerFoto(jugadorId: string): { publico: string; foto: number } | null {
    const r = this.db.prepare('UPDATE jugadores SET foto = foto + 1 WHERE partida_id = ? AND id = ?').run(this.partidaId, jugadorId);
    if (Number(r.changes) === 0) return null;
    const j = this.obtener(jugadorId);
    return j ? { publico: j.publico, foto: j.foto } : null;
  }

  /** Anota que ya no hay foto. Devuelve el identificador público para borrar el archivo. */
  quitarFoto(jugadorId: string): string | null {
    const j = this.obtener(jugadorId);
    if (!j) return null;
    this.db.prepare('UPDATE jugadores SET foto = 0 WHERE partida_id = ? AND id = ?').run(this.partidaId, jugadorId);
    return j.publico;
  }
}
