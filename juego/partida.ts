import { barajar, elegir } from './azar';
import { validarConfig, validarEquipos } from './config';
import { CANCIONES_POR_ORDEN, DECADA_MAXIMA, DECADA_MINIMA, decadaDe, ordenCorrecto, tieneDecadaJugable } from './cronologia';
import {
  PRUEBAS,
  type Accion,
  type Azar,
  type Cancion,
  type Config,
  type Equipo,
  type Estado,
  type Partida,
  type Prueba,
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

/**
 * ¿El turno en juego es de un desempate? Son los turnos que se añaden tras las rondas normales, solo para
 * los equipos empatados: no cuentan como «ronda X de Y» (saldría «ronda 2 de 1»).
 */
export function enDesempate(estado: Estado): boolean {
  const enJuego = estado.fase !== 'INICIO' && estado.fase !== 'FINAL';
  return enJuego && estado.turno >= estado.equipos.length * estado.config.rondas;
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
  if (canciones.length < CANCIONES_POR_ORDEN) {
    return { ok: false, error: `Hacen falta al menos ${CANCIONES_POR_ORDEN} canciones.` };
  }
  const errorPruebas = errorDePruebaSinCanciones(canciones, config);
  if (errorPruebas) return { ok: false, error: errorPruebas };

  const ordenRonda = equipos.map((e) => e.id);
  const ordenTurnos = Array.from({ length: config.rondas }, () => ordenRonda).flat();

  const estado: Estado = {
    fase: 'INICIO',
    pausado: false,
    config,
    equipos: [...equipos],
    ordenTurnos,
    turno: 0,
    canciones: [...canciones],
    usadas: [],
    prueba: null,
    cancionActual: null,
    trio: [],
    resultado: null,
    historial: [],
    rebarajadas: 0,
    empate: 'ninguno',
    ganadores: [],
  };
  return { ok: true, partida: { estado, pasado: [] } };
}

/**
 * Cada prueba activa tiene que poder salir siempre. Si no, la ruleta podría pararse en una que no se puede
 * jugar y el turno no avanzaría nunca. Las canciones quedan fijas al crear la partida, así que basta con
 * comprobarlo aquí. Hoy solo «Año de la canción» puede quedarse sin canciones: necesita una década con botón.
 */
function errorDePruebaSinCanciones(canciones: readonly Cancion[], config: Config): string | null {
  if (config.pruebas.decada.activa && !canciones.some((c) => tieneDecadaJugable(c.anio))) {
    return `«Año de la canción» necesita alguna canción de ${DECADA_MINIMA} a ${DECADA_MAXIMA + 9}. Desactívala o añade canciones de esos años.`;
  }
  return null;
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
      return empezar(estado);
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
    default:
      // Sin esto, una acción que ya no existe (un «robar» de una partida guardada antigua) devolvería
      // undefined y se tomaría como estado. Así se rechaza, y la partida antigua se archiva al recuperarla.
      return 'Acción desconocida.';
  }
}

function requiereFase(estado: Estado, ...fases: Estado['fase'][]): string | null {
  return fases.includes(estado.fase) ? null : `Acción no válida en la fase ${estado.fase}.`;
}

// ---------- Transiciones ----------

function empezar(estado: Estado): Paso {
  const error = requiereFase(estado, 'INICIO');
  if (error) return error;
  return { ...estado, fase: 'TURNO' };
}

/**
 * Elige `cantidad` canciones que no hayan salido. Si no quedan bastantes, se vuelven a barajar todas
 * (menos las excluidas). Cuando se piden varias (Cronología) se intenta que sean de años distintos,
 * para que el orden correcto no sea ambiguo. En Década solo valen canciones cuya década tenga botón.
 */
function elegirCanciones(
  estado: Estado,
  azar: Azar,
  cantidad: number,
  excluidas: ReadonlySet<string>,
  prueba: Prueba | null,
): { estado: Estado; canciones: Cancion[] } | string {
  const sirve = (c: Cancion) => prueba !== 'decada' || tieneDecadaJugable(c.anio);
  const disponibles = (usadas: ReadonlySet<string>) =>
    estado.canciones.filter((c) => !usadas.has(c.id) && !excluidas.has(c.id) && sirve(c));

  let usadas = estado.usadas;
  let rebarajadas = estado.rebarajadas;
  let pool = disponibles(new Set(usadas));
  if (pool.length < cantidad) {
    usadas = [];
    rebarajadas += 1;
    pool = disponibles(new Set());
  }
  if (pool.length < cantidad) return 'No quedan canciones disponibles.';

  const elegidas: Cancion[] = [];
  while (elegidas.length < cantidad) {
    const libres = pool.filter((c) => !elegidas.some((e) => e.id === c.id));
    const dedistinto = libres.filter((c) => !elegidas.some((e) => e.anio === c.anio));
    const candidatas = dedistinto.length > 0 ? dedistinto : libres;
    // Con la opción activa se agotan primero las que se pueden poner con un clic.
    const preferidas = estado.config.priorizarPreferidas ? candidatas.filter((c) => c.preferida === true) : [];
    elegidas.push(elegir(preferidas.length > 0 ? preferidas : candidatas, azar));
  }
  return { estado: { ...estado, usadas: [...usadas, ...elegidas.map((c) => c.id)], rebarajadas }, canciones: elegidas };
}

function girar(estado: Estado, azar: Azar): Paso {
  const error = requiereFase(estado, 'TURNO');
  if (error) return error;

  const activas = PRUEBAS.filter((p) => estado.config.pruebas[p].activa);
  if (activas.length === 0) return 'Tiene que haber al menos una prueba activa.';
  const prueba = elegir(activas, azar);

  const cuantas = prueba === 'cronologia' ? CANCIONES_POR_ORDEN : 1;
  const eleccion = elegirCanciones(estado, azar, cuantas, new Set(), prueba);
  if (typeof eleccion === 'string') return eleccion;

  return {
    ...eleccion.estado,
    fase: 'GIRANDO',
    prueba,
    cancionActual: prueba === 'cronologia' ? null : (eleccion.canciones[0] as Cancion),
    trio: prueba === 'cronologia' ? eleccion.canciones : [],
    resultado: null,
  };
}

/** Cambiar de canción no penaliza: la anterior queda libre para otro turno. */
function cambiarCancion(estado: Estado, azar: Azar): Paso {
  const error = requiereFase(estado, 'GIRANDO', 'PRUEBA');
  if (error) return error;
  const actuales = estado.prueba === 'cronologia' ? estado.trio : estado.cancionActual ? [estado.cancionActual] : [];
  if (actuales.length === 0) return 'No hay canción que cambiar.';

  const ids = new Set(actuales.map((c) => c.id));
  const sinActuales: Estado = { ...estado, usadas: estado.usadas.filter((id) => !ids.has(id)) };
  const eleccion = elegirCanciones(sinActuales, azar, actuales.length, ids, estado.prueba);
  if (typeof eleccion === 'string') return eleccion;
  return estado.prueba === 'cronologia'
    ? { ...eleccion.estado, trio: eleccion.canciones }
    : { ...eleccion.estado, cancionActual: eleccion.canciones[0] as Cancion };
}

function empezarPrueba(estado: Estado): Paso {
  const error = requiereFase(estado, 'GIRANDO');
  if (error) return error;
  return { ...estado, fase: 'PRUEBA' };
}

/** ¿Acierta la respuesta? Devuelve un `string` si la respuesta no corresponde a la prueba. */
function evaluar(estado: Estado, respuesta: Respuesta): { acierto: boolean } | string {
  const { prueba, cancionActual, trio } = estado;
  if (prueba === null || equipoEnTurno(estado) === null) return 'No hay prueba en curso.';

  // Lo que llega por la red ya viene validado, pero una acción guardada por otra versión podría traer
  // una respuesta que ya no existe: se rechaza en vez de romper al leer `acierto` de undefined.
  switch (respuesta?.tipo) {
    case 'dj':
      return { acierto: respuesta.acierto };
    case 'orden': {
      if (prueba !== 'cronologia') return 'Esta prueba no se responde ordenando canciones.';
      const bien = ordenCorrecto(trio, respuesta.ids);
      return bien === null ? 'Hay que ordenar exactamente las tres canciones.' : { acierto: bien };
    }
    case 'decada':
      if (prueba !== 'decada' || cancionActual === null) return 'Esta prueba no se responde con una década.';
      return { acierto: respuesta.decada === decadaDe(cancionActual.anio) };
    default:
      return 'Respuesta no válida.';
  }
}

function sumarPuntos(estado: Estado, equipoId: string, puntos: number, motivo: 'acierto' | 'ajuste'): Estado {
  if (puntos === 0) return estado;
  return { ...estado, historial: [...estado.historial, { turno: estado.turno, equipoId, puntos, motivo }] };
}

function responder(estado: Estado, respuesta: Respuesta): Paso {
  const error = requiereFase(estado, 'PRUEBA');
  if (error) return error;
  const evaluacion = evaluar(estado, respuesta);
  if (typeof evaluacion === 'string') return evaluacion;
  return evaluacion.acierto ? acertar(estado) : fallar(estado);
}

function tiempoAgotado(estado: Estado): Paso {
  if (estado.fase === 'PRUEBA') return fallar(estado);
  return `Acción no válida en la fase ${estado.fase}.`;
}

function acertar(estado: Estado): Paso {
  const equipoId = equipoEnTurno(estado);
  const { prueba } = estado;
  if (equipoId === null || prueba === null) return 'No hay prueba en curso.';
  const conPuntos = sumarPuntos(estado, equipoId, estado.config.pruebas[prueba].puntos, 'acierto');
  return { ...conPuntos, fase: 'SOLUCION', resultado: 'acierto' };
}

function fallar(estado: Estado): Paso {
  return { ...estado, fase: 'SOLUCION', resultado: 'fallo' };
}

function siguiente(estado: Estado): Paso {
  const error = requiereFase(estado, 'SOLUCION');
  if (error) return error;

  const limpio = { ...estado, prueba: null, cancionActual: null, trio: [], resultado: null };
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
  if (decision !== 'desempate') return 'Decisión de empate no válida.';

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
  const ajustado = sumarPuntos(estado, equipoId, aplicado, 'ajuste');
  // Con la partida terminada, corregir puntos puede cambiar quién gana: si no se recalcula, la pantalla
  // anunciaría a un equipo que ya no va primero y la canción de la boda la elegiría el equipo equivocado.
  return estado.fase === 'FINAL' ? recalcularFinal(estado, ajustado) : ajustado;
}

function recalcularFinal(antes: Estado, despues: Estado): Estado {
  const nuevo = terminar(despues);
  // Una victoria compartida que el DJ ya decidió se respeta mientras sigan empatados los mismos equipos.
  const mismos = nuevo.ganadores.length === antes.ganadores.length && nuevo.ganadores.every((id) => antes.ganadores.includes(id));
  if (antes.empate === 'compartida' && nuevo.empate === 'pendiente' && mismos) return { ...nuevo, empate: 'compartida' };
  return nuevo;
}

function pausar(estado: Estado): Paso {
  if (estado.fase === 'INICIO' || estado.fase === 'FINAL') return `No se puede pausar en la fase ${estado.fase}.`;
  return { ...estado, pausado: true };
}

function reanudar(estado: Estado): Paso {
  if (!estado.pausado) return 'La partida no está en pausa.';
  return { ...estado, pausado: false };
}
