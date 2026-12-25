import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import { afterAll, describe, expect, it } from 'vitest';
import { aplicar, azarConSemilla, decadaDe, equipoEnTurno, type Accion, type Azar, type Cancion, type Config, type Equipo, type Estado, type Partida } from '../juego';
import { abrirBd } from '../servidor/bd';
import { Juego, type Intento, type RelojPublico, type Salida } from '../servidor/juego';
import { SIN_EQUIPO } from '../servidor/sala';
import { Sesion } from '../servidor/sesion';
import { entrar } from './ayudas';
import { Rotura, catalogo, comprobar, config, entero, equipos, exigir, jugadaNormal, jugadaRara, ordenAlAzar, semillaDe, uno } from './reglas';

/*
 * Simulación del servidor: partidas al azar con el motor, la base de datos, la sala y el reloj de verdad.
 * Varios móviles por equipo pulsan a la vez que el DJ, se repiten pulsaciones (wifi perdida), pasa el
 * tiempo, se pausa, se cambia gente de equipo y se reinicia el servidor a mitad de partida.
 *
 * Junto al servidor va un modelo propio, escrito aparte, de lo que debería pasar. Tras cada paso se
 * comprueba lo mismo que en la simulación del motor y además:
 * - un móvil solo consigue algo si su equipo está en turno, en la fase buena y con el reloj corriendo;
 * - una pulsación repetida no cuenta dos veces, ni siquiera después de reiniciar;
 * - en la base hay exactamente una fila por acción aceptada;
 * - el reloj está donde debe según la fase, la pausa y lo que acaba de pasar;
 * - Pantalla y móviles nunca reciben la canción a adivinar ni el identificador privado de un móvil;
 * - al reiniciar, la partida, la gente y lo ya contado quedan igual, y una prueba en curso queda en pausa.
 *
 * Si algo falla, el mensaje da la semilla y los últimos pasos que llevaron al fallo.
 *
 *   TANDA=3 npx vitest run pruebas/simulacionServidor.test.ts             → 3 veces más partidas
 *   ESTADISTICAS=/ruta/cuentas.txt npx vitest run pruebas/simulacionServidor.test.ts
 *   ESCENARIO=reinicios SEMILLA=4 npx vitest run pruebas/simulacionServidor.test.ts
 */

const TANDA = Number(process.env.TANDA ?? 1);
/** ESTADISTICAS=archivo.txt apunta cuántas veces pasó cada cosa: así se ve que la simulación llega a los casos difíciles. */
const ESTADISTICAS = process.env.ESTADISTICAS ?? null;
const cuentas = new Map<string, number>();
const contar = (que: string) => cuentas.set(que, (cuentas.get(que) ?? 0) + 1);
const SOLO_ESCENARIO = process.env.ESCENARIO ?? null;
const SOLO_SEMILLA = process.env.SEMILLA === undefined ? null : Number(process.env.SEMILLA);

const PARADO: RelojPublico = { estado: 'parado', restanteMs: 0 };
const FASES_SECRETAS = new Set(['TURNO', 'GIRANDO', 'PRUEBA']);
const movilId = (n: number) => `movil-${String(n).padStart(4, '0')}`;

/** Las canciones de la prueba en curso, para saber si han cambiado. */
const enJuego = (e: Estado) => (e.prueba === 'cronologia' ? e.trio.map((c) => c.id).join(',') : (e.cancionActual?.id ?? ''));
const tiempoEntero = (e: Estado): RelojPublico => ({ estado: 'corriendo', restanteMs: e.config.pruebas[e.prueba!].segundos * 1000 });

// ---------- Lo que debería pasar (modelo aparte del servidor) ----------

/** ¿Debe salirle bien a un móvil de este equipo? */
function movilPuede(equipoId: string, intento: Intento, e: Estado, reloj: RelojPublico): boolean {
  if (equipoId === SIN_EQUIPO || e.pausado || equipoEnTurno(e) !== equipoId) return false;
  if (intento.tipo === 'girar') return e.fase === 'TURNO';
  if (intento.tipo !== 'responder' || e.fase !== 'PRUEBA') return false;
  if (reloj.estado !== 'corriendo' || reloj.restanteMs <= 0) return false;
  const r = intento.respuesta;
  if (r.tipo === 'decada') return e.prueba === 'decada';
  if (r.tipo === 'orden') {
    const trio = new Set(e.trio.map((c) => c.id));
    return e.prueba === 'cronologia' && r.ids.length === 3 && new Set(r.ids).size === 3 && r.ids.every((id) => trio.has(id));
  }
  return false; // un móvil nunca valida
}

/** El reloj tras una acción aceptada, sabiendo el de antes (y sin que haya pasado el tiempo entre medias). */
function relojTrasAccion(antes: Estado, despues: Estado, reloj: RelojPublico): RelojPublico {
  if (despues.fase !== 'PRUEBA') return PARADO;
  if (antes.fase !== 'PRUEBA') return tiempoEntero(despues);
  if (despues.pausado !== antes.pausado) {
    if (reloj.estado === 'parado') return reloj;
    return { estado: despues.pausado ? 'pausado' : 'corriendo', restanteMs: reloj.restanteMs };
  }
  if (enJuego(despues) !== enJuego(antes)) return tiempoEntero(despues);
  return reloj;
}

// ---------- Pasos ----------

type Paso =
  | { tipo: 'dj'; accion: Accion; repetir: boolean }
  | { tipo: 'deshacer'; repetir: boolean }
  | { tipo: 'movil'; movil: string; intento: Intento; repetir: boolean }
  | { tipo: 'esperar'; ms: number }
  | { tipo: 'mas10' }
  | { tipo: 'reanudarReloj' }
  | { tipo: 'reiniciar'; cerrarBase: boolean }
  | { tipo: 'cambiarEquipo'; nombre: string; equipoId: string }
  | { tipo: 'liberar'; nombre: string }
  | { tipo: 'entrar'; movil: string; nombre: string }
  | { tipo: 'entrada'; abierta: boolean };

function describir(p: Paso): string {
  const repite = 'repetir' in p && p.repetir ? ' (repite id)' : '';
  switch (p.tipo) {
    case 'dj':
      return `DJ ${JSON.stringify(p.accion)}${repite}`;
    case 'deshacer':
      return `DJ deshace${repite}`;
    case 'movil':
      return `${p.movil} ${JSON.stringify(p.intento)}${repite}`;
    case 'esperar':
      return `pasan ${p.ms / 1000} s`;
    case 'mas10':
      return 'DJ +10 s';
    case 'reanudarReloj':
      return 'DJ reanuda el reloj';
    case 'reiniciar':
      return p.cerrarBase ? 'se reinicia el servidor (cerrando la base)' : 'se reinicia el servidor';
    case 'cambiarEquipo':
      return `${p.nombre} pasa a ${p.equipoId || 'sin equipo'}`;
    case 'liberar':
      return `se suelta el móvil de ${p.nombre}`;
    case 'entrar':
      return `${p.movil} elige a ${p.nombre}`;
    case 'entrada':
      return p.abierta ? 'se abre la entrada' : 'se cierra la entrada';
  }
}

// ---------- El mundo: servidor + modelo ----------

class Mundo {
  hora = 1_000_000;
  readonly ahora = () => this.hora;
  juego!: Juego;
  db: DatabaseSync;
  /** Todos los móviles que han entrado alguna vez: uno soltado sigue pulsando con su id viejo. */
  readonly moviles: string[] = [];
  /** Ids ya contados, tal y como los guarda el servidor (con su prefijo). */
  private readonly vistos = new Set<string>();
  private readonly ultimoId = new Map<string, string>();
  private filas = 0;
  private n = 0;
  private readonly carpeta: string;
  private readonly ruta: string;
  /** Las semillas de la sesión salen de aquí, también tras reiniciar: así todo se puede repetir. */
  private readonly azarSesion: Azar;

  constructor(semilla: number, equiposPartida: Equipo[], canciones: Cancion[], ajustes: Config, azar: Azar) {
    this.carpeta = mkdtempSync(join(tmpdir(), 'ruleta-sim-'));
    this.ruta = join(this.carpeta, 'ruleta.sqlite');
    this.db = abrirBd(this.ruta);
    this.azarSesion = azarConSemilla(semilla + 7);
    const r = Sesion.nueva(this.db, equiposPartida, canciones, ajustes, { semilla: () => semillaDe(this.azarSesion), codigo: () => 'ABCD' });
    if (!r.ok) throw new Error(`no se pudo crear la partida: ${r.error}`);
    this.juego = new Juego({ db: this.db, sesion: r.sesion, ahora: this.ahora });
    // De 1 a 3 móviles por equipo, alguien sin equipo y alguien apuntado que aún no ha entrado.
    let k = 0;
    for (const eq of equiposPartida) {
      for (let i = entero(azar, 1, 3); i > 0; i--) this.entrarCon(movilId(++k), `Jugador ${k}`, eq.id);
    }
    this.entrarCon(movilId(++k), `Jugador ${k}`, SIN_EQUIPO);
    this.juego.sala.anadir('Sin móvil', equiposPartida[0]!.id);
  }

  private entrarCon(movil: string, nombre: string, equipoId: string): void {
    const r = entrar(this.juego.sala, movil, nombre, equipoId);
    if (r.ok && !this.moviles.includes(movil)) this.moviles.push(movil);
  }

  cerrar(): void {
    if (this.db.isOpen) this.db.close();
    rmSync(this.carpeta, { recursive: true, force: true });
  }

  private reloj(): RelojPublico {
    return this.juego.mensajeControl().reloj;
  }

  private nuevoId(): string {
    return `a${++this.n}`;
  }

  private idPara(quien: string, repetir: boolean): string {
    const id = repetir ? (this.ultimoId.get(quien) ?? this.nuevoId()) : this.nuevoId();
    this.ultimoId.set(quien, id);
    return id;
  }

  /** Personas de la lista, por nombre (los ids cambian al soltar un móvil; los nombres no). */
  persona(nombre: string) {
    return this.juego.sala.listar().find((j) => j.nombre === nombre) ?? null;
  }

  hacer(p: Paso): void {
    switch (p.tipo) {
      case 'dj': {
        const id = this.idPara('dj', p.repetir);
        const clave = `c:${id}`;
        const esperado = this.vistos.has(clave) ? 'duplicada' : aplicar(this.juego.partida, p.accion, azarConSemilla(0)).ok ? 'acepta' : 'rechaza';
        this.medir(clave, esperado, () => this.juego.desdeControl(id, p.accion));
        return;
      }
      case 'deshacer': {
        const id = this.idPara('dj', p.repetir);
        const clave = `c:${id}`;
        const esperado = this.vistos.has(clave) ? 'duplicada' : this.juego.partida.pasado.length > 0 ? 'acepta' : 'rechaza';
        this.medir(clave, esperado, () => this.juego.deshacerDesdeControl(id));
        return;
      }
      case 'movil': {
        const id = this.idPara(p.movil, p.repetir);
        const clave = `j:${p.movil}:${id}`;
        const quien = this.juego.sala.obtener(p.movil);
        const esperado = !quien
          ? 'rechaza'
          : this.vistos.has(clave)
            ? 'duplicada'
            : movilPuede(quien.equipoId, p.intento, this.juego.partida.estado, this.reloj())
              ? 'acepta'
              : 'rechaza';
        this.medir(clave, esperado, () => this.juego.intentar(p.movil, id, p.intento));
        return;
      }
      case 'esperar': {
        const r = this.reloj();
        this.hora += p.ms;
        const esperado = r.estado === 'corriendo' ? { estado: 'corriendo', restanteMs: Math.max(0, r.restanteMs - p.ms) } : r;
        exigir(isDeepStrictEqual(this.reloj(), esperado), 'el reloj no cuenta bien el tiempo', JSON.stringify(this.reloj()));
        return;
      }
      case 'mas10': {
        const r = this.reloj();
        this.juego.sumarTiempo();
        const esperado = r.estado === 'parado' ? r : { estado: r.estado, restanteMs: r.restanteMs + 10_000 };
        exigir(isDeepStrictEqual(this.reloj(), esperado), '+10 s no suma diez segundos', `${JSON.stringify(r)} → ${JSON.stringify(this.reloj())}`);
        return;
      }
      case 'reanudarReloj': {
        const r = this.reloj();
        this.juego.reanudarReloj();
        const reanuda = r.estado === 'pausado' && !this.juego.partida.estado.pausado;
        const esperado = reanuda ? { estado: 'corriendo', restanteMs: r.restanteMs } : r;
        exigir(isDeepStrictEqual(this.reloj(), esperado), 'reanudar el reloj no hace lo que debe', `${JSON.stringify(r)} → ${JSON.stringify(this.reloj())}`);
        return;
      }
      case 'reiniciar':
        this.reiniciar(p.cerrarBase);
        return;
      case 'cambiarEquipo': {
        const j = this.persona(p.nombre);
        if (j) this.juego.cambiarSala((s) => s.cambiarEquipo(j.id, p.equipoId));
        return;
      }
      case 'liberar': {
        const j = this.persona(p.nombre);
        if (j) this.juego.cambiarSala((s) => s.liberar(j.id));
        return;
      }
      case 'entrar':
        this.entrarCon(p.movil, p.nombre, SIN_EQUIPO);
        return;
      case 'entrada':
        this.juego.cambiarSala((s) => s.fijarEntrada(p.abierta));
        return;
    }
  }

  /** Ejecuta algo que pasa por la sesión y compara lo que hace el servidor con lo que debería hacer. */
  private medir(clave: string, esperado: 'acepta' | 'rechaza' | 'duplicada', hacer: () => Salida): void {
    const antes: Partida = this.juego.partida;
    contar(`${clave.startsWith('j:') ? 'móvil' : 'DJ'} ${esperado} en ${antes.estado.fase}`);
    const relojAntes = this.reloj();
    let s: Salida;
    try {
      s = hacer();
    } catch (error) {
      throw new Rotura(`el servidor lanza una excepción: ${(error as Error).message}`, 'excepción en el servidor');
    }
    if (esperado === 'rechaza') {
      exigir(!s.ok, 'el servidor acepta algo que debía rechazar');
      exigir(this.juego.partida === antes, 'algo rechazado cambió la partida');
      exigir(isDeepStrictEqual(this.reloj(), relojAntes), 'algo rechazado cambió el reloj');
      return;
    }
    exigir(s.ok, 'el servidor rechaza algo que debía aceptar', s.ok ? '' : s.error);
    if (esperado === 'duplicada') {
      exigir(s.duplicada, 'una pulsación repetida cuenta otra vez');
      exigir(this.juego.partida === antes, 'una pulsación repetida cambió la partida');
      return;
    }
    exigir(!s.duplicada, 'una pulsación nueva se toma por repetida');
    this.vistos.add(clave);
    this.filas++;
    const relojEsperado = relojTrasAccion(antes.estado, this.juego.partida.estado, relojAntes);
    exigir(
      isDeepStrictEqual(this.reloj(), relojEsperado),
      'el reloj no está donde debe tras una acción',
      `${antes.estado.fase} → ${this.juego.partida.estado.fase}: ${JSON.stringify(this.reloj())} en vez de ${JSON.stringify(relojEsperado)}`,
    );
  }

  /** Como al cerrar y volver a abrir la app: todo tiene que quedar igual (y la prueba en curso, en pausa). */
  private reiniciar(cerrarBase: boolean): void {
    const antes = this.juego.partida;
    contar(`reinicio en ${antes.estado.fase}`);
    const gente = this.juego.sala.listar();
    if (cerrarBase) {
      this.db.close();
      this.db = abrirBd(this.ruta);
    }
    const sesion = Sesion.continuar(this.db, { semilla: () => semillaDe(this.azarSesion) });
    exigir(sesion !== null, 'al reiniciar no hay partida que continuar');
    this.juego = new Juego({ db: this.db, sesion, ahora: this.ahora });
    exigir(isDeepStrictEqual(this.juego.partida, antes), 'al reiniciar la partida (o lo que se puede deshacer) no queda igual');
    exigir(isDeepStrictEqual(this.juego.sala.listar(), gente), 'al reiniciar cambia la lista de gente');
    for (const id of this.vistos) exigir(this.juego.sesion.haVisto(id), 'al reiniciar se olvida una pulsación ya contada', id);
    const e = this.juego.partida.estado;
    const esperado = e.fase === 'PRUEBA' ? { estado: 'pausado', restanteMs: tiempoEntero(e).restanteMs } : PARADO;
    exigir(isDeepStrictEqual(this.reloj(), esperado), 'tras reiniciar el reloj no queda en pausa con el tiempo entero', JSON.stringify(this.reloj()));
  }

  /** Lo que tiene que cumplirse siempre, pase lo que pase. */
  comprobarTodo(): void {
    const e = this.juego.partida.estado;
    comprobar(e);
    const { n } = this.db.prepare('SELECT COUNT(*) AS n FROM acciones WHERE partida_id = ?').get(this.juego.sesion.partidaId) as { n: number };
    exigir(n === this.filas, 'en la base no hay una fila por acción aceptada', `${n} filas, ${this.filas} aceptadas`);

    const r = this.reloj();
    exigir(r.restanteMs >= 0, 'reloj negativo');
    if (e.fase !== 'PRUEBA') exigir(r.estado === 'parado', 'el reloj corre fuera de una prueba', `${e.fase}: ${r.estado}`);
    if (e.fase === 'PRUEBA' && e.pausado) exigir(r.estado === 'pausado', 'partida en pausa con el reloj corriendo');

    const gente = this.juego.sala.listar();
    const privados = gente.map((j) => j.id);
    const secretos = FASES_SECRETAS.has(e.fase) && e.cancionActual ? [e.cancionActual.titulo, e.cancionActual.artista, `"${e.cancionActual.id}"`] : [];
    const pantalla = JSON.stringify(this.juego.mensajePantalla());
    for (const s of secretos) exigir(!pantalla.includes(s), 'la Pantalla recibe la canción a adivinar', e.fase);
    for (const id of privados) exigir(!pantalla.includes(id), 'la Pantalla recibe el identificador privado de alguien');
    const enTurno = e.fase !== 'INICIO' && e.fase !== 'FINAL' ? equipoEnTurno(e) : null;
    for (const j of gente) {
      const m = this.juego.mensajeJugador(j.id);
      exigir(m !== null, 'alguien de la lista se queda sin mensaje', j.nombre);
      const texto = JSON.stringify(m);
      for (const s of secretos) exigir(!texto.includes(s), 'un móvil recibe la canción a adivinar', e.fase);
      for (const id of privados) exigir(!texto.includes(id), 'un móvil recibe el identificador privado de alguien');
      exigir(m.esMiTurno === (j.equipoId !== SIN_EQUIPO && j.equipoId === enTurno), '«es mi turno» no cuadra', j.nombre);
      const gana = e.fase === 'FINAL' && e.empate !== 'pendiente' && e.ganadores.includes(j.equipoId);
      exigir(m.puedeProponerBoda === gana, '«puede elegir canción para la boda» no cuadra', j.nombre);
    }
    exigir(this.juego.mensajeJugador('movil-ajeno-9999') === null, 'un móvil que no está en la lista recibe mensaje');
  }
}

// ---------- Generar pasos ----------

/** Lo que pulsaría un móvil cualquiera: con sentido o no. */
function intentoAlAzar(e: Estado, azar: Azar): Intento {
  const r = azar();
  if (r < 0.25) return { tipo: 'girar' };
  if (r < 0.3) return { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } }; // un móvil no valida
  if (r < 0.33) return { tipo: 'robar' } as unknown as Intento; // una página antigua
  if (e.prueba === 'cronologia' && e.trio.length === 3) {
    const ids = r < 0.9 ? ordenAlAzar(e, azar) : [e.trio[0]!.id, e.trio[0]!.id, 'c999'];
    return { tipo: 'responder', respuesta: { tipo: 'orden', ids } };
  }
  const buena = e.cancionActual ? decadaDe(e.cancionActual.anio) : 1980;
  return { tipo: 'responder', respuesta: { tipo: 'decada', decada: azar() < 0.5 ? buena : buena + 10 } };
}

/** Un móvil de ese equipo que siga dentro, si hay. */
function movilDe(m: Mundo, equipoId: string | null, azar: Azar): string | null {
  const suyos = m.moviles.filter((id) => {
    const j = m.juego.sala.obtener(id);
    return j !== null && j.equipoId === equipoId;
  });
  return suyos.length > 0 ? uno(azar, suyos) : null;
}

/** El juego normal: en las pruebas que se responden en el móvil responde el móvil del equipo; lo demás, el DJ. */
function pasoNormal(m: Mundo, azar: Azar): Paso {
  const e = m.juego.partida.estado;
  const movil = movilDe(m, e.fase === 'TURNO' || e.fase === 'PRUEBA' ? equipoEnTurno(e) : null, azar);
  if (e.fase === 'TURNO' && movil && azar() < 0.6) return { tipo: 'movil', movil, intento: { tipo: 'girar' }, repetir: false };
  if (e.fase === 'PRUEBA' && !e.pausado && movil && (e.prueba === 'cronologia' || e.prueba === 'decada') && azar() < 0.7) {
    return { tipo: 'movil', movil, intento: intentoAlAzar(e, azar), repetir: false };
  }
  if (e.fase === 'PRUEBA' && azar() < 0.2) return { tipo: 'esperar', ms: entero(azar, 1, 25) * 1000 };
  // Con la partida acabada, a veces el DJ deshace y vuelve a jugar el último turno (y se vuelve a calcular el final).
  if (e.fase === 'FINAL' && e.empate !== 'pendiente' && azar() < 0.4) return { tipo: 'deshacer', repetir: false };
  return { tipo: 'dj', accion: jugadaNormal(e, azar), repetir: false };
}

function pasoDeMovil(m: Mundo, azar: Azar, repetir = azar() < 0.15): Paso {
  return { tipo: 'movil', movil: uno(azar, m.moviles), intento: intentoAlAzar(m.juego.partida.estado, azar), repetir };
}

function pasoDeReloj(m: Mundo, azar: Azar): Paso {
  const r = azar();
  if (r < 0.4) return { tipo: 'esperar', ms: entero(azar, 0, 30) * 1000 + entero(azar, 0, 999) };
  if (r < 0.6) return { tipo: 'dj', accion: { tipo: m.juego.partida.estado.pausado ? 'reanudar' : 'pausar' }, repetir: false };
  if (r < 0.8) return { tipo: 'mas10' };
  return { tipo: 'reanudarReloj' };
}

function pasoDeSala(m: Mundo, azar: Azar): Paso {
  const gente = m.juego.sala.listar();
  const alguien = uno(azar, gente).nombre;
  const r = azar();
  if (r < 0.45) return { tipo: 'cambiarEquipo', nombre: alguien, equipoId: uno(azar, [...m.juego.partida.estado.equipos.map((x) => x.id), SIN_EQUIPO]) };
  if (r < 0.65) return { tipo: 'liberar', nombre: alguien };
  if (r < 0.9) {
    // Un móvil vuelve a entrar: el mismo de antes (recarga) o uno nuevo.
    const movil = azar() < 0.5 ? uno(azar, m.moviles) : movilId(500 + m.moviles.length);
    return { tipo: 'entrar', movil, nombre: alguien };
  }
  return { tipo: 'entrada', abierta: azar() < 0.7 };
}

// ---------- Escenarios ----------

interface Escenario {
  nombre: string;
  partidas: number;
  pasos: number;
  paso: (m: Mundo, azar: Azar) => Paso;
}

const ESCENARIOS: Escenario[] = [
  {
    nombre: 'partida con móviles y DJ',
    partidas: 4,
    pasos: 120,
    paso: (m, a) => (a() < 0.85 ? pasoNormal(m, a) : pasoDeMovil(m, a, false)),
  },
  {
    nombre: 'reloj: esperas, pausas y +10',
    partidas: 4,
    pasos: 120,
    paso: (m, a) => (a() < 0.4 ? pasoDeReloj(m, a) : pasoNormal(m, a)),
  },
  {
    nombre: 'reinicios a mitad de partida',
    partidas: 4,
    pasos: 120,
    paso: (m, a) => (a() < 0.15 ? { tipo: 'reiniciar', cerrarBase: a() < 0.5 } : a() < 0.15 ? pasoDeReloj(m, a) : pasoNormal(m, a)),
  },
  {
    nombre: 'pulsaciones repetidas (wifi perdida)',
    partidas: 4,
    pasos: 120,
    paso: (m, a) => {
      if (a() < 0.35) return a() < 0.5 ? pasoDeMovil(m, a, true) : { tipo: 'dj', accion: jugadaNormal(m.juego.partida.estado, a), repetir: true };
      return pasoNormal(m, a);
    },
  },
  {
    nombre: 'gente que cambia de equipo o de móvil en plena partida',
    partidas: 4,
    pasos: 120,
    paso: (m, a) => (a() < 0.25 ? pasoDeSala(m, a) : a() < 0.2 ? pasoDeMovil(m, a) : pasoNormal(m, a)),
  },
  {
    nombre: 'deshacer desde Control con móviles',
    partidas: 4,
    pasos: 120,
    paso: (m, a) => (a() < 0.25 ? { tipo: 'deshacer', repetir: a() < 0.2 } : pasoNormal(m, a)),
  },
  {
    nombre: 'todo a la vez',
    partidas: 5,
    pasos: 160,
    paso: (m, a) => {
      const r = a();
      if (r < 0.06) return { tipo: 'reiniciar', cerrarBase: a() < 0.5 };
      if (r < 0.16) return pasoDeReloj(m, a);
      if (r < 0.26) return pasoDeSala(m, a);
      if (r < 0.36) return pasoDeMovil(m, a);
      if (r < 0.42) return { tipo: 'deshacer', repetir: a() < 0.2 };
      if (r < 0.52) return { tipo: 'dj', accion: jugadaRara(m.juego.partida.estado, a), repetir: a() < 0.2 };
      return pasoNormal(m, a);
    },
  },
];

function jugar(esc: Escenario, semilla: number): string | null {
  const azar = azarConSemilla(semilla);
  const m = new Mundo(semilla, equipos(azar, 2, 5), catalogo.normal(azar), config(azar), azar);
  const traza: string[] = [];
  try {
    m.comprobarTodo();
    for (let n = 0; n < esc.pasos; n++) {
      const paso = esc.paso(m, azar);
      traza.push(describir(paso));
      m.hacer(paso);
      m.comprobarTodo();
    }
    // Y al final, una vez más: cerrar y volver a abrir no puede cambiar nada.
    traza.push(describir({ tipo: 'reiniciar', cerrarBase: true }));
    m.hacer({ tipo: 'reiniciar', cerrarBase: true });
    m.comprobarTodo();
    return null;
  } catch (error) {
    if (!(error instanceof Rotura)) throw error;
    const ultimos = traza.slice(-12).map((t, i, l) => `    ${traza.length - l.length + i + 1}. ${t}`);
    return [`«${error.clave}» (SEMILLA=${semilla}, en el paso ${traza.length})`, `  ${error.message}`, '  últimos pasos:', ...ultimos].join('\n');
  } finally {
    m.cerrar();
  }
}

describe('simulación del servidor', () => {
  for (const esc of ESCENARIOS) {
    if (SOLO_ESCENARIO !== null && !esc.nombre.includes(SOLO_ESCENARIO)) continue;
    const semillas = SOLO_SEMILLA !== null ? [SOLO_SEMILLA] : Array.from({ length: esc.partidas * TANDA }, (_, i) => i + 1);
    it(`${esc.nombre} (${semillas.length} partidas)`, () => {
      const fallos: string[] = [];
      const vistos = new Set<string>();
      for (const semilla of semillas) {
        const fallo = jugar(esc, semilla);
        if (fallo === null) continue;
        const clave = fallo.slice(0, fallo.indexOf('»') + 1);
        if (vistos.has(clave)) continue; // de cada clase de fallo basta con el primero
        vistos.add(clave);
        fallos.push(fallo);
      }
      expect(fallos, fallos.join('\n\n')).toEqual([]);
    }, 180_000);
  }
  if (ESTADISTICAS !== null) {
    afterAll(() => writeFileSync(ESTADISTICAS, [...cuentas.entries()].sort().map(([k, v]) => `${String(v).padStart(6)}  ${k}`).join('\n') + '\n'));
  }
});
