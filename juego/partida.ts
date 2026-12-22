import { barajar, elegir } from './azar';
import {
  CANCIONES_INICIALES_POR_EQUIPO,
  validarConfig,
  validarEquipos,
} from './config';
import { decadaDe, huecoCorrecto, insertarEnHueco, insertarOrdenada } from './cronologia';
import {
  PRUEBAS,
  type Accion,
  type Azar,
  type Cancion,
  type Config,
  type Equipo,
  type Estado,
  type Partida,
  type Respuesta,
  type Resultado,
  type ResultadoAccion,
} from './tipos';

/*
 * Todas las reglas son funciones puras: reciben un estado y devuelven otro.
 * Los pasos internos devuelven `Estado` si salen bien o un `string` con el motivo
 * si la acción no es válida. `aplicar` convierte eso en un resultado público.
 */

type Paso = Estado | string;

// ---------- Consultas ----------

export function equipoEnTurno(estado: Estado): string | null {
  return estado.ordenTurnos[estado.turno] ?? null;
}

export function puntosDe(estado: Estado, equipoId: string): number {
  return estado.historial
    .filter((apunte) => apunte.equipoId === equipoId)
    .reduce((suma, apunte) => suma + apunte.puntos, 0);
}

export function marcador(estado: Estado): Record<string, number> {
  return Object.fromEntries(estado.equipos.map((e) => [e.id, puntosDe(estado, e.id)]));
}

export function rondaActual(estado: Estado): number {
  return Math.floor(estado.turno / estado.equipos.length) + 1;
}

// ---------- Creación ----------

export function crearPartida(
  equipos: readonly Equipo[],
  canciones: readonly Cancion[],
  config: Config,
): ResultadoAccion {
  const errorEquipos = validarEquipos(equipos);
  if (errorEquipos) return { ok: false, error: errorEquipos };
  const errorConfig = validarConfig(config);
  if (errorConfig) return { ok: false, error: errorConfig };
  if (new Set(canciones.map((c) => c.id)).size !== canciones.length) {
    return { ok: false, error: 'Hay canciones con el mismo id.' };
  }
  const necesarias = equipos.length * CANCIONES_INICIALES_POR_EQUIPO + 1;
  if (canciones.length < necesarias) {
    return { ok: false, error: `Hacen falta al menos ${necesarias} canciones para ${equipos.length} equipos.` };
  }

  const ordenRonda = equipos.map((e) => e.id);
  const ordenTurnos = Array.from({ length: config.rondas }, () => ordenRonda).flat();

  const estado: Estado = {
    fase: 'INICIO',
    pausado: false,
    config,
    equipos: [...equipos],
    ordenTurnos,
    turno: 0,
    lineas: Object.fromEntries(equipos.map((e) => [e.id, []])),
    canciones: [...canciones],
    usadas: [],
    prueba: null,
    cancionActual: null,
    ladronId: null,
    resultado: null,
    historial: [],
    rebarajadas: 0,
    empate: 'ninguno',
    ganadores: [],
  };
  return { ok: true, partida: { estado, pasado: [] } };
}

// ---------- API pública ----------

export function aplicar(partida: Partida, accion: Accion, azar: Azar): ResultadoAccion {
  const paso = ejecutar(partida.estado, accion, azar);
  if (typeof paso === 'string') return { ok: false, error: paso };
  return { ok: true, partida: { estado: paso, pasado: [...partida.pasado, partida.estado] } };
}

export function deshacer(partida: Partida): ResultadoAccion {
  const anterior = partida.pasado[partida.pasado.length - 1];
  if (anterior === undefined) return { ok: false, error: 'No hay nada que deshacer.' };
  return { ok: true, partida: { estado: anterior, pasado: partida.pasado.slice(0, -1) } };
}

// ---------- Despacho ----------

const ACCIONES_CON_PAUSA = new Set<Accion['tipo']>(['reanudar', 'ajustarPuntos']);

function ejecutar(estado: Estado, accion: Accion, azar: Azar): Paso {
  if (estado.pausado && !ACCIONES_CON_PAUSA.has(accion.tipo)) return 'La partida está en pausa.';
  switch (accion.tipo) {
    case 'empezar':
      return empezar(estado, azar);
    case 'girar':
      return girar(estado, azar);
    case 'cambiarCancion':
      return cambiarCancion(estado, azar);
    case 'empezarPrueba':
      return empezarPrueba(estado);
    case 'responder':
      return responder(estado, accion.respuesta);
    case 'tiempoAgotado':
      return tiempoAgotado(estado);
    case 'robar':
      return robar(estado, accion.equipoId);
    case 'responderRobo':
      return responderRobo(estado, accion.respuesta);
    case 'nadieRoba':
      return nadieRoba(estado);
    case 'siguiente':
      return siguiente(estado);
    case 'ajustarPuntos':
      return ajustarPuntos(estado, accion.equipoId, accion.delta);
    case 'pausar':
      return pausar(estado);
    case 'reanudar':
      return reanudar(estado);
    case 'resolverEmpate':
      return resolverEmpate(estado, accion.decision);
  }
}

function requiereFase(estado: Estado, ...fases: Estado['fase'][]): string | null {
  return fases.includes(estado.fase) ? null : `Acción no válida en la fase ${estado.fase}.`;
}

// ---------- Transiciones ----------

function empezar(estado: Estado, azar: Azar): Paso {
  const error = requiereFase(estado, 'INICIO');
  if (error) return error;

  const barajadas = barajar(estado.canciones, azar);
  const lineas: Record<string, Cancion[]> = {};
  const usadas: string[] = [];
  let cursor = 0;
  for (const equipo of estado.equipos) {
    const reparto = barajadas.slice(cursor, cursor + CANCIONES_INICIALES_POR_EQUIPO);
    cursor += CANCIONES_INICIALES_POR_EQUIPO;
    lineas[equipo.id] = reparto.reduce<Cancion[]>((linea, c) => insertarOrdenada(linea, c), []);
    usadas.push(...reparto.map((c) => c.id));
  }
  return { ...estado, fase: 'TURNO', lineas, usadas };
}

function elegirCancion(estado: Estado, azar: Azar, excluirId: string | null): { estado: Estado; cancion: Cancion } | string {
  const enLineas = new Set(Object.values(estado.lineas).flat().map((c) => c.id));
  const disponibles = (usadas: Set<string>) =>
    estado.canciones.filter((c) => !usadas.has(c.id) && !enLineas.has(c.id) && c.id !== excluirId);

  let usadas = estado.usadas;
  let rebarajadas = estado.rebarajadas;
  let pool = disponibles(new Set(usadas));
  if (pool.length === 0) {
    // Se acabaron las canciones: se vuelven a barajar todas las que no están en una línea.
    usadas = [];
    rebarajadas += 1;
    pool = disponibles(new Set());
  }
  if (pool.length === 0) return 'No quedan canciones disponibles.';

  // Con la opción activa se agotan primero las que se pueden poner con un clic.
  const preferidas = estado.config.priorizarPreferidas ? pool.filter((c) => c.preferida === true) : [];
  const cancion = elegir(preferidas.length > 0 ? preferidas : pool, azar);
  return { estado: { ...estado, usadas: [...usadas, cancion.id], rebarajadas }, cancion };
}

function girar(estado: Estado, azar: Azar): Paso {
  const error = requiereFase(estado, 'TURNO');
  if (error) return error;

  const activas = PRUEBAS.filter((p) => estado.config.pruebas[p].activa);
  if (activas.length === 0) return 'Tiene que haber al menos una prueba activa.';
  const prueba = elegir(activas, azar);

  const eleccion = elegirCancion(estado, azar, null);
  if (typeof eleccion === 'string') return eleccion;

  return {
    ...eleccion.estado,
    fase: 'GIRANDO',
    prueba,
    cancionActual: eleccion.cancion,
    ladronId: null,
    resultado: null,
  };
}

/** Cambiar de canción no penaliza: la anterior queda libre para otro turno. */
function cambiarCancion(estado: Estado, azar: Azar): Paso {
  const error = requiereFase(estado, 'GIRANDO', 'PRUEBA');
  if (error) return error;
  const actual = estado.cancionActual;
  if (actual === null) return 'No hay canción que cambiar.';

  const sinActual: Estado = { ...estado, usadas: estado.usadas.filter((id) => id !== actual.id) };
  const eleccion = elegirCancion(sinActual, azar, actual.id);
  if (typeof eleccion === 'string') return eleccion;
  return { ...eleccion.estado, cancionActual: eleccion.cancion };
}

function empezarPrueba(estado: Estado): Paso {
  const error = requiereFase(estado, 'GIRANDO');
  if (error) return error;
  return { ...estado, fase: 'PRUEBA' };
}

/** ¿Acierta la respuesta? Devuelve un `string` si la respuesta no corresponde a la prueba. */
function evaluar(estado: Estado, respuesta: Respuesta): { acierto: boolean; indice: number | null } | string {
  const { prueba, cancionActual } = estado;
  const equipoId = equipoEnTurno(estado);
  if (prueba === null || cancionActual === null || equipoId === null) return 'No hay prueba en curso.';

  switch (respuesta.tipo) {
    case 'dj':
      return { acierto: respuesta.acierto, indice: null };
    case 'hueco': {
      if (prueba !== 'cronologia') return 'Esta prueba no se responde con un hueco.';
      const linea = estado.lineas[equipoId] ?? [];
      return { acierto: huecoCorrecto(linea, respuesta.indice, cancionActual.anio), indice: respuesta.indice };
    }
    case 'decada':
      if (prueba !== 'decada') return 'Esta prueba no se responde con una década.';
      return { acierto: respuesta.decada === decadaDe(cancionActual.anio), indice: null };
  }
}

function sumarPuntos(estado: Estado, equipoId: string, puntos: number, motivo: 'acierto' | 'robo' | 'ajuste'): Estado {
  if (puntos === 0) return estado;
  return { ...estado, historial: [...estado.historial, { turno: estado.turno, equipoId, puntos, motivo }] };
}

function responder(estado: Estado, respuesta: Respuesta): Paso {
  const error = requiereFase(estado, 'PRUEBA');
  if (error) return error;
  const evaluacion = evaluar(estado, respuesta);
  if (typeof evaluacion === 'string') return evaluacion;
  return evaluacion.acierto ? acertar(estado, evaluacion.indice) : fallar(estado);
}

function tiempoAgotado(estado: Estado): Paso {
  if (estado.fase === 'PRUEBA') return fallar(estado);
  if (estado.fase === 'ROBANDO') return cerrarRobo(estado, false);
  return `Acción no válida en la fase ${estado.fase}.`;
}

function acertar(estado: Estado, indice: number | null): Paso {
  const equipoId = equipoEnTurno(estado);
  const { prueba, cancionActual } = estado;
  if (equipoId === null || prueba === null || cancionActual === null) return 'No hay prueba en curso.';

  let siguienteEstado = sumarPuntos(estado, equipoId, estado.config.pruebas[prueba].puntos, 'acierto');
  if (prueba === 'cronologia') {
    const linea = estado.lineas[equipoId] ?? [];
    const nueva = indice === null ? insertarOrdenada(linea, cancionActual) : insertarEnHueco(linea, indice, cancionActual);
    siguienteEstado = { ...siguienteEstado, lineas: { ...siguienteEstado.lineas, [equipoId]: nueva } };
  }
  return { ...siguienteEstado, fase: 'SOLUCION', resultado: 'acierto' };
}

function fallar(estado: Estado): Paso {
  // Con el robo activo, otro equipo tiene una oportunidad; si no, se muestra la solución.
  if (estado.config.robo) return { ...estado, fase: 'ROBO', resultado: 'fallo' };
  return { ...estado, fase: 'SOLUCION', resultado: 'fallo' };
}

function robar(estado: Estado, equipoId: string): Paso {
  const error = requiereFase(estado, 'ROBO');
  if (error) return error;
  if (!estado.equipos.some((e) => e.id === equipoId)) return 'Ese equipo no existe.';
  if (equipoId === equipoEnTurno(estado)) return 'El equipo en turno no puede robar.';
  // Solo se llega a ROBANDO una vez: la primera acción cambia la fase y las siguientes se rechazan.
  return { ...estado, fase: 'ROBANDO', ladronId: equipoId };
}

function responderRobo(estado: Estado, respuesta: Respuesta): Paso {
  const error = requiereFase(estado, 'ROBANDO');
  if (error) return error;
  const evaluacion = evaluar(estado, respuesta);
  if (typeof evaluacion === 'string') return evaluacion;
  return cerrarRobo(estado, evaluacion.acierto);
}

/** Un solo intento. Si roba con éxito solo gana el punto: la canción no entra en ninguna línea. */
function cerrarRobo(estado: Estado, acierto: boolean): Paso {
  if (estado.ladronId === null) return 'No hay ladrón.';
  const resultado: Resultado = acierto ? 'robo' : 'robo-fallido';
  const conPuntos = acierto
    ? sumarPuntos(estado, estado.ladronId, estado.config.puntosRobo, 'robo')
    : estado;
  return { ...conPuntos, fase: 'SOLUCION', resultado };
}

function nadieRoba(estado: Estado): Paso {
  const error = requiereFase(estado, 'ROBO');
  if (error) return error;
  return { ...estado, fase: 'SOLUCION', resultado: 'nadie-roba' };
}

function siguiente(estado: Estado): Paso {
  const error = requiereFase(estado, 'SOLUCION');
  if (error) return error;

  const limpio = { ...estado, prueba: null, cancionActual: null, ladronId: null, resultado: null };
  const turno = estado.turno + 1;
  if (turno < estado.ordenTurnos.length) return { ...limpio, fase: 'TURNO', turno };
  return terminar({ ...limpio, turno });
}

function terminar(estado: Estado): Estado {
  const puntos = marcador(estado);
  const maximo = Math.max(...Object.values(puntos));
  const ganadores = estado.equipos.filter((e) => puntos[e.id] === maximo).map((e) => e.id);
  return { ...estado, fase: 'FINAL', ganadores, empate: ganadores.length > 1 ? 'pendiente' : 'ninguno' };
}

function resolverEmpate(estado: Estado, decision: 'compartida' | 'desempate'): Paso {
  const error = requiereFase(estado, 'FINAL');
  if (error) return error;
  if (estado.empate !== 'pendiente') return 'No hay un empate por resolver.';
  if (decision === 'compartida') return { ...estado, empate: 'compartida' };

  // Desempate: una ronda extra solo con los equipos empatados.
  return {
    ...estado,
    fase: 'TURNO',
    empate: 'ninguno',
    ordenTurnos: [...estado.ordenTurnos, ...estado.ganadores],
    ganadores: [],
  };
}

function ajustarPuntos(estado: Estado, equipoId: string, delta: number): Paso {
  if (estado.fase === 'INICIO') return 'La partida no ha empezado.';
  if (!estado.equipos.some((e) => e.id === equipoId)) return 'Ese equipo no existe.';
  if (!Number.isInteger(delta) || delta === 0) return 'El ajuste debe ser un entero distinto de cero.';
  // Nunca se baja de cero: se recorta el ajuste para que el marcador no quede negativo.
  const actuales = puntosDe(estado, equipoId);
  const aplicado = Math.max(delta, -actuales);
  if (aplicado === 0) return 'El equipo ya está a cero puntos.';
  return sumarPuntos(estado, equipoId, aplicado, 'ajuste');
}

function pausar(estado: Estado): Paso {
  if (estado.fase === 'INICIO' || estado.fase === 'FINAL') return `No se puede pausar en la fase ${estado.fase}.`;
  return { ...estado, pausado: true };
}

function reanudar(estado: Estado): Paso {
  if (!estado.pausado) return 'La partida no está en pausa.';
  return { ...estado, pausado: false };
}
