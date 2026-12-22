import {
  PRUEBAS,
  equipoEnTurno,
  porAnio,
  marcador,
  rondaActual,
  type Cancion,
  type Config,
  type Estado,
  type Fase,
  type Prueba,
  type Resultado,
} from '../juego';

/*
 * Qué recibe cada ventana. Las vistas se construyen campo a campo (lista blanca): si el
 * estado del juego gana un campo nuevo, no llega a Pantalla ni a los móviles por descuido.
 *
 * Antes de la solución NO viaja la canción actual (ni título, ni artista, ni año, ni id).
 */

export interface CancionPublica {
  id: string;
  titulo: string;
  artista: string;
  anio: number;
}

/** Lo que se sabe de una canción antes de la solución: sin el año, que es lo que hay que averiguar. */
export interface CancionSinAnio {
  id: string;
  titulo: string;
  artista: string;
}

export interface EquipoPublico {
  id: string;
  nombre: string;
  puntos: number;
}

export interface VistaPublica {
  fase: Fase;
  pausado: boolean;
  ronda: number;
  totalRondas: number;
  equipoEnTurnoId: string | null;
  prueba: Prueba | null;
  /** Pruebas que entran en la ruleta, en su orden de siempre. */
  pruebasActivas: Prueba[];
  /** Puntos y segundos de la prueba en curso, para mostrarlos. */
  ajustePrueba: { puntos: number; segundos: number } | null;
  ladronId: string | null;
  resultado: Resultado | null;
  equipos: EquipoPublico[];
  /** Solo existe en SOLUCION y FINAL. */
  solucion: CancionPublica | null;
  /** Cronología: las tres canciones a ordenar, sin año, mientras se juega la prueba. */
  trio: CancionSinAnio[] | null;
  /** Cronología: las tres canciones con su año y en el orden correcto. Solo en SOLUCION. */
  solucionOrden: CancionPublica[] | null;
  empate: Estado['empate'];
  ganadores: string[];
  config: Pick<Config, 'robo' | 'puntosRobo' | 'segundosRobo'>;
}

export interface VistaJugador extends VistaPublica {
  /** Vacío si el DJ aún no le ha puesto equipo. */
  miEquipoId: string;
  esMiTurno: boolean;
  /** Puede pulsar "Robar": hay robo abierto y no es su equipo. */
  puedeRobar: boolean;
}

const publica = (c: Cancion): CancionPublica => ({ id: c.id, titulo: c.titulo, artista: c.artista, anio: c.anio });

const sinAnio = (c: Cancion): CancionSinAnio => ({ id: c.id, titulo: c.titulo, artista: c.artista });

const FASES_CON_TRIO: readonly Fase[] = ['PRUEBA', 'ROBO', 'ROBANDO', 'SOLUCION'];

const solucionVisible = (fase: Fase): boolean => fase === 'SOLUCION' || fase === 'FINAL';

export function vistaPantalla(estado: Estado): VistaPublica {
  const puntos = marcador(estado);
  const ajuste = estado.prueba ? estado.config.pruebas[estado.prueba] : null;
  const hayRonda = estado.fase !== 'INICIO' && estado.fase !== 'FINAL';
  return {
    fase: estado.fase,
    pausado: estado.pausado,
    ronda: hayRonda ? rondaActual(estado) : 0,
    totalRondas: estado.config.rondas,
    equipoEnTurnoId: hayRonda ? equipoEnTurno(estado) : null,
    prueba: estado.prueba,
    pruebasActivas: PRUEBAS.filter((p) => estado.config.pruebas[p].activa),
    ajustePrueba: ajuste ? { puntos: ajuste.puntos, segundos: ajuste.segundos } : null,
    ladronId: estado.ladronId,
    resultado: estado.resultado,
    equipos: estado.equipos.map((e) => ({
      id: e.id,
      nombre: e.nombre,
      puntos: puntos[e.id] ?? 0,
    })),
    solucion: solucionVisible(estado.fase) && estado.cancionActual ? publica(estado.cancionActual) : null,
    trio: estado.prueba === 'cronologia' && FASES_CON_TRIO.includes(estado.fase) ? estado.trio.map(sinAnio) : null,
    solucionOrden: estado.prueba === 'cronologia' && estado.fase === 'SOLUCION' ? porAnio(estado.trio).map(publica) : null,
    empate: estado.empate,
    ganadores: estado.ganadores,
    config: { robo: estado.config.robo, puntosRobo: estado.config.puntosRobo, segundosRobo: estado.config.segundosRobo },
  };
}

export function vistaJugador(estado: Estado, miEquipoId: string): VistaJugador {
  const base = vistaPantalla(estado);
  return {
    ...base,
    miEquipoId,
    esMiTurno: miEquipoId !== '' && base.equipoEnTurnoId === miEquipoId,
    puedeRobar: miEquipoId !== '' && estado.fase === 'ROBO' && base.equipoEnTurnoId !== miEquipoId,
  };
}

/** Control (solo desde el propio Mac) ve todo, incluida la canción oculta. */
export interface VistaControl extends VistaPublica {
  cancionOculta: CancionPublica | null;
  /** Cronología: las tres canciones con año, en el orden en que se enseñan a los jugadores. */
  trioOculto: CancionPublica[] | null;
  puedeDeshacer: boolean;
  rebarajadas: number;
}

export function vistaControl(estado: Estado, puedeDeshacer: boolean): VistaControl {
  return {
    ...vistaPantalla(estado),
    cancionOculta: estado.cancionActual ? publica(estado.cancionActual) : null,
    trioOculto: estado.prueba === 'cronologia' && estado.trio.length > 0 ? estado.trio.map(publica) : null,
    puedeDeshacer,
    rebarajadas: estado.rebarajadas,
  };
}
