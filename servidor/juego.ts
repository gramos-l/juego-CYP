import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { equipoEnTurno, type Accion, type Partida, type Respuesta } from '../juego';
import { limpiarJpeg } from './imagen';
import { Boda, type CancionBoda } from './boda';
import * as reloj from './reloj';
import { SIN_EQUIPO, Sala, type Jugador } from './sala';
import { Sesion } from './sesion';
import { vistaControl, vistaJugador, vistaPantalla, type VistaControl, type VistaJugador, type VistaPublica } from './vistas';

/*
 * La partida tal como la ve el servidor: reglas + guardado + sala + reloj + permisos.
 *
 * Los móviles solo envían INTENCIONES (girar, responder, robar). Aquí se comprueba quién es,
 * de qué equipo, si es su turno, la fase y el tiempo, y solo entonces se traduce a una acción
 * del motor. Nunca se acepta un número de puntos ni una validación de un móvil.
 */

export type Intento =
  | { tipo: 'girar' }
  | { tipo: 'robar' }
  | { tipo: 'responder'; respuesta: Respuesta }
  | { tipo: 'responderRobo'; respuesta: Respuesta };

export type Salida = { ok: true; duplicada: boolean } | { ok: false; error: string };

export interface RelojPublico {
  estado: reloj.Reloj['estado'];
  restanteMs: number;
}

/** Lo que se ve de cada persona. El identificador del móvil es privado: nunca sale aquí. */
export interface JugadorPublico {
  nombre: string;
  /** Vacío si aún no tiene equipo. */
  equipoId: string;
  conMovil: boolean;
  /** Dirección de su foto, o null si no ha puesto ninguna. Lleva un identificador público, nunca el del móvil. */
  fotoUrl: string | null;
}

export type MensajePantalla = VistaPublica & {
  reloj: RelojPublico;
  codigo: string;
  entradaAbierta: boolean;
  jugadores: JugadorPublico[];
};
export type MensajeJugador = VistaJugador & {
  reloj: RelojPublico;
  jugadores: JugadorPublico[];
  /** ¿Puede esta persona proponer una canción para la boda ahora mismo? */
  puedeProponerBoda: boolean;
  miCancionBoda: { titulo: string; artista: string } | null;
  miFotoUrl: string | null;
  miNombre: string;
};
export type MensajeControl = VistaControl & {
  reloj: RelojPublico;
  codigo: string;
  entradaAbierta: boolean;
  jugadores: Array<Jugador & { fotoUrl: string | null }>;
};

export interface Dependencias {
  db: DatabaseSync;
  sesion: Sesion;
  /** Hora en milisegundos. Se sustituye en las pruebas. */
  ahora?: () => number;
}

/** La foto se sirve con el identificador público; `v` cambia con cada foto nueva para saltarse la caché. */
export const urlDeFoto = (publico: string, version: number): string | null => (version > 0 ? `/fotos/${publico}.jpg?v=${version}` : null);

export class Juego {
  readonly sesion: Sesion;
  readonly sala: Sala;
  readonly boda: Boda;
  private readonly ahora: () => number;
  private reloj: reloj.Reloj = reloj.RELOJ_PARADO;
  private readonly oyentes = new Set<() => void>();

  constructor({ sesion, db, ahora }: Dependencias) {
    this.sesion = sesion;
    this.ahora = ahora ?? Date.now;
    this.boda = new Boda(db, sesion.partidaId);
    this.sala = new Sala(db, sesion.partidaId, sesion.partida.estado.equipos.map((e) => e.id));
    // Tras recuperar una partida, el reloj no se sabe: si hay una prueba en curso queda en pausa con su tiempo completo.
    this.reloj = this.relojInicialTrasRecuperar();
  }

  get partida(): Partida {
    return this.sesion.partida;
  }

  /** Avisa de cualquier cambio (para repartir las vistas por WebSocket). */
  suscribir(oyente: () => void): () => void {
    this.oyentes.add(oyente);
    return () => this.oyentes.delete(oyente);
  }

  private notificar(): void {
    for (const oyente of this.oyentes) oyente();
  }

  // ---------- Mensajes ----------

  private relojPublico(): RelojPublico {
    const ahora = this.ahora();
    return { estado: this.reloj.estado, restanteMs: reloj.restanteMs(this.reloj, ahora) };
  }

  private jugadoresPublicos(): JugadorPublico[] {
    return this.sala.listar().map((j) => ({ nombre: j.nombre, equipoId: j.equipoId, conMovil: j.conMovil, fotoUrl: urlDeFoto(j.publico, j.foto) }));
  }

  mensajePantalla(): MensajePantalla {
    return {
      ...vistaPantalla(this.partida.estado),
      reloj: this.relojPublico(),
      codigo: this.sesion.codigo,
      entradaAbierta: this.sala.entradaAbierta(),
      jugadores: this.jugadoresPublicos(),
    };
  }

  /** null si ese móvil no está registrado en la partida. */
  mensajeJugador(jugadorId: string): MensajeJugador | null {
    const jugador = this.sala.obtener(jugadorId);
    if (!jugador) return null;
    const propia = this.boda.deJugador(jugadorId);
    return {
      ...vistaJugador(this.partida.estado, jugador.equipoId),
      reloj: this.relojPublico(),
      jugadores: this.jugadoresPublicos(),
      puedeProponerBoda: this.puedeProponerBoda(jugador.equipoId),
      miNombre: jugador.nombre,
      miFotoUrl: urlDeFoto(jugador.publico, jugador.foto),
      miCancionBoda: propia ? { titulo: propia.titulo, artista: propia.artista } : null,
    };
  }

  /** Guarda la foto de una persona (ya validada y limpia). `carpeta` es la carpeta de fotos de la aplicación. */
  guardarFoto(jugadorId: string, bruto: unknown, carpeta: string): { ok: true } | { ok: false; error: string } {
    if (!this.sala.obtener(jugadorId)) return { ok: false, error: 'No estás en esta partida.' };
    const limpia = limpiarJpeg(bruto);
    if (!limpia.ok) return limpia;
    const nueva = this.sala.ponerFoto(jugadorId);
    if (!nueva) return { ok: false, error: 'No estás en esta partida.' };
    mkdirSync(carpeta, { recursive: true });
    writeFileSync(join(carpeta, `${nueva.publico}.jpg`), limpia.datos);
    this.notificar();
    return { ok: true };
  }

  quitarFoto(jugadorId: string, carpeta: string): boolean {
    const publico = this.sala.quitarFoto(jugadorId);
    if (publico === null) return false;
    rmSync(join(carpeta, `${publico}.jpg`), { force: true });
    this.notificar();
    return true;
  }

  /** Solo las personas del equipo ganador, al final, y cuando el empate ya está resuelto. */
  private puedeProponerBoda(equipoId: string): boolean {
    const e = this.partida.estado;
    return e.fase === 'FINAL' && e.empate !== 'pendiente' && e.ganadores.includes(equipoId);
  }

  /** Un móvil ganador propone su canción para la boda. El servidor decide si puede; el móvil solo aporta texto. */
  proponerBoda(jugadorId: string, titulo: unknown, artista: unknown): { ok: true; cancion: CancionBoda } | { ok: false; error: string } {
    const jugador = this.sala.obtener(jugadorId);
    if (!jugador) return { ok: false, error: 'No estás en esta partida.' };
    if (!this.puedeProponerBoda(jugador.equipoId)) return { ok: false, error: 'Solo el equipo ganador puede elegir canción, al terminar.' };
    const r = this.boda.proponer(jugadorId, jugador.nombre, titulo, artista);
    if (r.ok) this.notificar();
    return r;
  }

  mensajeControl(): MensajeControl {
    return {
      ...vistaControl(this.partida.estado, this.partida.pasado.length > 0),
      reloj: this.relojPublico(),
      codigo: this.sesion.codigo,
      entradaAbierta: this.sala.entradaAbierta(),
      jugadores: this.sala.listar().map((j) => ({ ...j, fotoUrl: urlDeFoto(j.publico, j.foto) })),
    };
  }

  // ---------- Desde un móvil ----------

  intentar(jugadorId: string, idAccion: string, intento: Intento): Salida {
    const jugador = this.sala.obtener(jugadorId);
    if (!jugador) return { ok: false, error: 'No estás en esta partida.' };
    // Un reintento de algo que ya contó (wifi perdida tras pulsar) se confirma sin volver a validar:
    // la fase ya ha avanzado y daría un error engañoso.
    if (this.sesion.haVisto(`j:${jugadorId}:${idAccion}`)) return { ok: true, duplicada: true };
    if (jugador.equipoId === SIN_EQUIPO) return { ok: false, error: 'Todavía no tienes equipo. Pídeselo al DJ.' };
    const estado = this.partida.estado;
    const ahora = this.ahora();

    let accion: Accion;
    switch (intento.tipo) {
      case 'girar':
        if (estado.fase !== 'TURNO') return { ok: false, error: 'Ahora no se puede girar.' };
        if (equipoEnTurno(estado) !== jugador.equipoId) return { ok: false, error: 'No es el turno de tu equipo.' };
        accion = { tipo: 'girar' };
        break;
      case 'robar':
        if (estado.fase !== 'ROBO') return { ok: false, error: 'Ahora no se puede robar.' };
        accion = { tipo: 'robar', equipoId: jugador.equipoId };
        break;
      case 'responder':
        if (estado.fase !== 'PRUEBA') return { ok: false, error: 'Ahora no se puede responder.' };
        if (equipoEnTurno(estado) !== jugador.equipoId) return { ok: false, error: 'No es el turno de tu equipo.' };
        if (!this.respuestaDeMovilValida(intento.respuesta)) return { ok: false, error: 'Respuesta no permitida.' };
        if (!reloj.aceptaRespuestasDeMoviles(this.reloj, ahora)) return { ok: false, error: 'Se acabó el tiempo.' };
        accion = { tipo: 'responder', respuesta: intento.respuesta };
        break;
      case 'responderRobo':
        if (estado.fase !== 'ROBANDO') return { ok: false, error: 'Ahora no se puede responder.' };
        if (estado.ladronId !== jugador.equipoId) return { ok: false, error: 'No eres el equipo que roba.' };
        if (!this.respuestaDeMovilValida(intento.respuesta)) return { ok: false, error: 'Respuesta no permitida.' };
        if (!reloj.aceptaRespuestasDeMoviles(this.reloj, ahora)) return { ok: false, error: 'Se acabó el tiempo.' };
        accion = { tipo: 'responderRobo', respuesta: intento.respuesta };
        break;
    }
    // El prefijo evita que un móvil gaste los ids de otro.
    return this.aplicar(`j:${jugadorId}:${idAccion}`, accion);
  }

  /** Un móvil nunca valida: solo puede ordenar las tres canciones o elegir una década. */
  private respuestaDeMovilValida(respuesta: Respuesta): boolean {
    return respuesta.tipo === 'orden' || respuesta.tipo === 'decada';
  }

  // ---------- Desde Control ----------

  /** Control puede ejecutar cualquier acción del motor. */
  desdeControl(idAccion: string, accion: Accion): Salida {
    return this.aplicar(`c:${idAccion}`, accion);
  }

  deshacerDesdeControl(idAccion: string): Salida {
    return this.aplicar(`c:${idAccion}`, null);
  }

  /** Suma 10 segundos al reloj (también si ya se agotó). */
  sumarTiempo(segundos = reloj.SEGUNDOS_EXTRA): void {
    this.reloj = reloj.sumar(this.reloj, segundos, this.ahora());
    this.notificar();
  }

  /** Reanuda un reloj que quedó en pausa al recuperar la partida tras un cierre. */
  reanudarReloj(): void {
    if (this.reloj.estado !== 'pausado' || this.partida.estado.pausado) return;
    this.reloj = reloj.reanudar(this.reloj, this.ahora());
    this.notificar();
  }

  // ---------- Sala (para Control y para los móviles al entrar) ----------

  /** Ejecuta un cambio en la sala y avisa a las ventanas. */
  cambiarSala<T>(trabajo: (sala: Sala) => T): T {
    const resultado = trabajo(this.sala);
    this.notificar();
    return resultado;
  }

  // ---------- Interno ----------

  private aplicar(id: string, accion: Accion | null): Salida {
    const antes = this.partida.estado;
    const r = accion === null ? this.sesion.ejecutar({ id, deshacer: true }) : this.sesion.ejecutar({ id, accion });
    if (!r.ok) return r;
    if (r.duplicada) return { ok: true, duplicada: true };
    this.sincronizarReloj(antes.fase, antes.pausado);
    this.notificar();
    return { ok: true, duplicada: false };
  }

  /** El reloj sigue a la fase: arranca al empezar la prueba o el robo y se para en la solución. */
  private sincronizarReloj(faseAntes: string, pausadoAntes: boolean): void {
    const estado = this.partida.estado;
    const ahora = this.ahora();

    if (estado.pausado !== pausadoAntes && estado.fase === faseAntes) {
      this.reloj = estado.pausado ? reloj.pausar(this.reloj, ahora) : reloj.reanudar(this.reloj, ahora);
      return;
    }
    if (estado.fase === faseAntes) return;
    this.reloj = this.relojParaFase(estado.fase, ahora);
    if (estado.pausado) this.reloj = reloj.pausar(this.reloj, ahora);
  }

  private relojParaFase(fase: string, ahora: number): reloj.Reloj {
    const { prueba, config } = this.partida.estado;
    if (fase === 'PRUEBA' && prueba) return reloj.iniciar(config.pruebas[prueba].segundos, ahora);
    if (fase === 'ROBANDO') return reloj.iniciar(config.segundosRobo, ahora);
    return reloj.RELOJ_PARADO;
  }

  private relojInicialTrasRecuperar(): reloj.Reloj {
    const ahora = this.ahora();
    const completo = this.relojParaFase(this.partida.estado.fase, ahora);
    return completo.estado === 'parado' ? completo : reloj.pausar(completo, ahora);
  }
}

