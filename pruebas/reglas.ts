import { isDeepStrictEqual } from 'node:util';
import {
  PRUEBAS,
  barajar,
  decadaDe,
  equipoEnTurno,
  marcador,
  porAnio,
  tieneDecadaJugable,
  type Accion,
  type Azar,
  type Cancion,
  type Config,
  type Equipo,
  type Estado,
  type Prueba,
} from '../juego';
import { vistaControl, vistaJugador, vistaPantalla } from '../servidor/vistas';

/*
 * Lo común a las simulaciones (motor y servidor): partidas al azar, jugadas normales y absurdas,
 * y las reglas que el juego nunca debe romper.
 */

export const entero = (azar: Azar, min: number, max: number) => min + Math.floor(azar() * (max - min + 1));
export const uno = <T>(azar: Azar, lista: readonly T[]): T => lista[Math.floor(azar() * lista.length)] as T;
export const semillaDe = (azar: Azar) => Math.floor(azar() * 0x1_0000_0000);

// ---------- Catálogos, ajustes y equipos ----------

/** Títulos y artistas son marcas únicas para poder buscar fugas en lo que se envía a los móviles. */
export const cancion = (i: number, anio: number, preferida = false): Cancion => ({
  id: `c${i + 1}`,
  titulo: `TIT${i + 1}SECRETO`,
  artista: `ART${i + 1}SECRETO`,
  anio,
  ...(preferida ? { preferida: true } : {}),
});

export const catalogo = {
  normal: (azar: Azar) => Array.from({ length: entero(azar, 25, 60) }, (_, i) => cancion(i, entero(azar, 1950, 2025), azar() < 0.3)),
  minimo: (azar: Azar) => Array.from({ length: entero(azar, 3, 5) }, (_, i) => cancion(i, entero(azar, 1950, 2025))),
  mismoAnio: (azar: Azar) => Array.from({ length: entero(azar, 3, 12) }, (_, i) => cancion(i, uno(azar, [1999, 1999, 2000]))),
  clasica: (azar: Azar) => Array.from({ length: entero(azar, 3, 20) }, (_, i) => cancion(i, entero(azar, 1000, 1940))),
  mezcla: (azar: Azar) =>
    Array.from({ length: entero(azar, 3, 30) }, (_, i) => cancion(i, azar() < 0.5 ? entero(azar, 1000, 1940) : entero(azar, 1950, 2029))),
};

export function config(azar: Azar, opciones: { solo?: Prueba; con?: Prueba; puntos?: readonly number[] } = {}): Config {
  const pruebas = {} as Config['pruebas'];
  for (const p of PRUEBAS) {
    const activa = opciones.solo ? p === opciones.solo : p === opciones.con || azar() < 0.6;
    pruebas[p] = { activa, puntos: uno(azar, opciones.puntos ?? [0, 1, 2, 3]), segundos: entero(azar, 1, 40) };
  }
  if (!PRUEBAS.some((p) => pruebas[p].activa)) pruebas[uno(azar, PRUEBAS)].activa = true;
  return { pruebas, rondas: entero(azar, 1, 3), ...(azar() < 0.4 ? { priorizarPreferidas: azar() < 0.5 } : {}) };
}

export const equipos = (azar: Azar, min = 2, max = 8): Equipo[] =>
  Array.from({ length: entero(azar, min, max) }, (_, i) => ({ id: `e${i + 1}`, nombre: `Equipo ${i + 1}` }));

// ---------- Jugadas ----------

export type Jugada = Accion | 'deshacer';

/** Un orden para el trío: el bueno, el del revés o uno cualquiera. */
export function ordenAlAzar(e: Estado, azar: Azar): string[] {
  const bueno = porAnio(e.trio).map((c) => c.id);
  const r = azar();
  if (r < 0.4) return bueno;
  if (r < 0.7) return [...bueno].reverse();
  return barajar(bueno, azar);
}

/** Lo que haría un DJ o un móvil normal en esta fase. */
export function jugadaNormal(e: Estado, azar: Azar): Accion {
  if (e.pausado) return { tipo: 'reanudar' };
  switch (e.fase) {
    case 'INICIO':
      return { tipo: 'empezar' };
    case 'TURNO':
      return { tipo: 'girar' };
    case 'GIRANDO':
      return azar() < 0.15 ? { tipo: 'cambiarCancion' } : { tipo: 'empezarPrueba' };
    case 'PRUEBA': {
      const r = azar();
      if (r < 0.1) return { tipo: 'tiempoAgotado' };
      if (r < 0.15) return { tipo: 'cambiarCancion' };
      if (e.prueba === 'cronologia' && r > 0.35) return { tipo: 'responder', respuesta: { tipo: 'orden', ids: ordenAlAzar(e, azar) } };
      if (e.prueba === 'decada' && e.cancionActual && r > 0.35) {
        const buena = decadaDe(e.cancionActual.anio);
        return { tipo: 'responder', respuesta: { tipo: 'decada', decada: azar() < 0.5 ? buena : buena + 10 } };
      }
      return { tipo: 'responder', respuesta: { tipo: 'dj', acierto: azar() < 0.5 } };
    }
    case 'SOLUCION':
      return { tipo: 'siguiente' };
    case 'FINAL':
      if (e.empate === 'pendiente') return { tipo: 'resolverEmpate', decision: azar() < 0.5 ? 'compartida' : 'desempate' };
      return { tipo: 'ajustarPuntos', equipoId: uno(azar, e.equipos).id, delta: uno(azar, [-2, -1, 1, 2]) };
  }
}

/** Cualquier cosa, venga o no a cuento: el motor tiene que rechazarla sin romperse ni cambiar nada. */
export function jugadaRara(e: Estado, azar: Azar): Accion {
  const equipo = azar() < 0.8 ? uno(azar, e.equipos).id : uno(azar, ['', 'zzz', '__proto__']);
  const trio = e.trio.map((c) => c.id);
  return uno<Accion>(azar, [
    { tipo: 'empezar' },
    { tipo: 'girar' },
    { tipo: 'cambiarCancion' },
    { tipo: 'empezarPrueba' },
    { tipo: 'tiempoAgotado' },
    { tipo: 'siguiente' },
    { tipo: 'pausar' },
    { tipo: 'reanudar' },
    { tipo: 'resolverEmpate', decision: uno(azar, ['compartida', 'desempate'] as const) },
    { tipo: 'ajustarPuntos', equipoId: equipo, delta: uno(azar, [0, 1, -1, 7, -50, 0.5, Number.NaN]) },
    { tipo: 'responder', respuesta: { tipo: 'dj', acierto: azar() < 0.5 } },
    { tipo: 'responder', respuesta: { tipo: 'orden', ids: ['c1', 'c2', 'no-existe'].slice(0, entero(azar, 0, 3)) } },
    { tipo: 'responder', respuesta: { tipo: 'orden', ids: trio.length === 3 ? [trio[0]!, trio[0]!, trio[1]!] : [] } },
    { tipo: 'responder', respuesta: { tipo: 'decada', decada: uno(azar, [1950, 1980, 2020, 1900, 1985]) } },
    // Lo que el servidor nunca deja pasar, pero que podría venir de un registro guardado por otra versión.
    { tipo: 'robar', equipoId: equipo } as unknown as Accion,
    { tipo: 'responder', respuesta: { tipo: 'inventada' } } as unknown as Accion,
    { tipo: 'responder' } as unknown as Accion,
    { tipo: 'resolverEmpate', decision: 'otra' } as unknown as Accion,
  ]);
}

// ---------- Reglas que siempre se cumplen ----------

export class Rotura extends Error {
  /** El tipo de fallo sin números ni datos: sirve para saber si al reducir sigue siendo «el mismo». */
  readonly clave: string;
  constructor(mensaje: string, clave = mensaje) {
    super(mensaje);
    this.clave = clave;
  }
}

export function exigir(condicion: unknown, regla: string, detalle = ''): asserts condicion {
  if (!condicion) throw new Rotura(detalle ? `${regla}: ${detalle}` : regla, regla);
}

const FASES_SECRETAS = new Set(['TURNO', 'GIRANDO', 'PRUEBA']);

export function comprobar(e: Estado): void {
  const ids = new Set(e.canciones.map((c) => c.id));
  const puntos = marcador(e);

  for (const eq of e.equipos) exigir((puntos[eq.id] ?? 0) >= 0, 'puntos negativos', eq.id);
  for (const a of e.historial) {
    exigir(Number.isInteger(a.puntos) && a.puntos !== 0, 'apunte de puntos raro', JSON.stringify(a));
    exigir(e.equipos.some((x) => x.id === a.equipoId), 'puntos para un equipo que no existe', a.equipoId);
  }
  exigir(new Set(e.usadas).size === e.usadas.length, 'canciones usadas repetidas');
  exigir(e.usadas.every((id) => ids.has(id)), 'canción usada que no está en el catálogo');
  if (e.pausado) exigir(e.fase !== 'INICIO' && e.fase !== 'FINAL', 'pausa fuera de la partida', e.fase);
  exigir(e.ordenTurnos.every((id) => e.equipos.some((x) => x.id === id)), 'turno de un equipo que no existe');
  exigir(e.ordenTurnos.length >= e.equipos.length * e.config.rondas, 'faltan turnos');

  switch (e.fase) {
    case 'INICIO':
      exigir(e.turno === 0 && e.prueba === null && e.cancionActual === null && e.trio.length === 0, 'INICIO con restos');
      break;
    case 'TURNO':
      exigir(e.turno < e.ordenTurnos.length, 'TURNO fuera del orden de turnos');
      exigir(e.prueba === null && e.cancionActual === null && e.trio.length === 0 && e.resultado === null, 'TURNO con restos del anterior');
      break;
    case 'GIRANDO':
    case 'PRUEBA':
    case 'SOLUCION':
      exigir(e.turno < e.ordenTurnos.length, 'prueba fuera del orden de turnos', e.fase);
      exigir(e.prueba !== null, 'fase de prueba sin prueba', e.fase);
      exigir(e.config.pruebas[e.prueba].activa, 'salió una prueba desactivada', e.prueba);
      if (e.prueba === 'cronologia') {
        exigir(e.trio.length === 3 && new Set(e.trio.map((c) => c.id)).size === 3, 'trío mal formado');
        exigir(e.cancionActual === null, 'cronología con canción suelta');
        exigir(e.trio.every((c) => e.usadas.includes(c.id)), 'canción del trío sin marcar como usada');
      } else {
        exigir(e.cancionActual !== null && e.trio.length === 0, 'prueba sin su canción', e.prueba);
        exigir(e.usadas.includes(e.cancionActual.id), 'canción actual sin marcar como usada');
        if (e.prueba === 'decada') exigir(tieneDecadaJugable(e.cancionActual.anio), 'Año de la canción con una década sin botón', String(e.cancionActual.anio));
      }
      exigir((e.fase === 'SOLUCION') === (e.resultado !== null), 'resultado fuera de la solución');
      break;
    case 'FINAL': {
      exigir(e.turno === e.ordenTurnos.length, 'FINAL antes de acabar los turnos');
      exigir(e.prueba === null && e.cancionActual === null && e.trio.length === 0, 'FINAL con restos');
      const maximo = Math.max(...e.equipos.map((x) => puntos[x.id] ?? 0));
      const lideres = e.equipos.filter((x) => puntos[x.id] === maximo).map((x) => x.id);
      exigir(isDeepStrictEqual([...e.ganadores].sort(), [...lideres].sort()), 'el ganador anunciado no es el que va primero', `ganadores ${e.ganadores}, marcador ${JSON.stringify(puntos)}`);
      if (e.empate !== 'ninguno') exigir(lideres.length > 1, 'empate con un solo líder', e.empate);
      else exigir(lideres.length === 1, 'empate sin resolver marcado como «ninguno»');
      break;
    }
  }
  // La ronda que se enseña existe: los turnos de más son de un desempate y se marcan como tal.
  const pantalla = vistaPantalla(e);
  if (e.fase !== 'INICIO' && e.fase !== 'FINAL') {
    const valida = pantalla.ronda >= 1 && pantalla.ronda <= pantalla.totalRondas;
    exigir(pantalla.desempate || valida, 'se enseña una ronda que no existe', `ronda ${pantalla.ronda} de ${pantalla.totalRondas}`);
    exigir(pantalla.desempate === e.turno >= e.equipos.length * e.config.rondas, 'desempate marcado en un turno normal (o al revés)');
  } else {
    exigir(!pantalla.desempate, 'desempate fuera de la partida', e.fase);
  }

  // Fugas: antes de la solución no viaja nada de la canción a adivinar, ni los años del trío.
  const enTurno = equipoEnTurno(e) ?? '';
  for (const v of [pantalla, vistaJugador(e, enTurno), vistaJugador(e, '')]) {
    const texto = JSON.stringify(v);
    if (FASES_SECRETAS.has(e.fase) && e.cancionActual) {
      exigir(!texto.includes(e.cancionActual.titulo) && !texto.includes(e.cancionActual.artista), 'fuga de la canción a adivinar', e.fase);
      exigir(!texto.includes(`"${e.cancionActual.id}"`), 'fuga del id de la canción a adivinar', e.fase);
    }
    if (e.fase === 'GIRANDO') exigir(v.trio === null, 'el trío se ve mientras gira la ruleta');
    if (e.fase === 'PRUEBA' && v.trio) exigir(v.trio.every((c) => !('anio' in c)), 'año del trío antes de la solución');
    if (v.solucion) exigir(e.fase === 'SOLUCION' || e.fase === 'FINAL', 'solución antes de tiempo');
  }
  vistaControl(e, true);
  // Lo guardado es JSON: el estado tiene que sobrevivir al viaje sin cambiar.
  exigir(isDeepStrictEqual(JSON.parse(JSON.stringify(e)), e), 'el estado no sobrevive a JSON');
}
