// Tipos del dominio. Sin dependencias de interfaz ni de servidor.

export type Prueba = 'cronologia' | 'artista' | 'titulo' | 'decada' | 'continua';

export const PRUEBAS: readonly Prueba[] = ['cronologia', 'artista', 'titulo', 'decada', 'continua'];

export interface Cancion {
  id: string;
  titulo: string;
  artista: string;
  anio: number;
  /** Tiene enlace directo o audio propio. Solo se usa si `Config.priorizarPreferidas` está activo. */
  preferida?: boolean;
}

export interface AjustePrueba {
  activa: boolean;
  puntos: number;
  segundos: number;
}

export interface Config {
  pruebas: Record<Prueba, AjustePrueba>;
  rondas: number;
  robo: boolean;
  puntosRobo: number;
  segundosRobo: number;
  /** Elegir antes las canciones con enlace directo o audio propio, mientras queden. */
  priorizarPreferidas?: boolean;
}

export interface Equipo {
  id: string;
  nombre: string;
}

export type Fase =
  | 'INICIO'
  | 'TURNO'
  | 'GIRANDO'
  | 'PRUEBA'
  | 'ROBO'
  | 'ROBANDO'
  | 'SOLUCION'
  | 'FINAL';

/** Cada cambio de puntos queda aquí. Los puntos de un equipo son la suma de sus apuntes. */
export interface Apunte {
  turno: number;
  equipoId: string;
  puntos: number;
  motivo: 'acierto' | 'robo' | 'ajuste';
}

export type Resultado = 'acierto' | 'fallo' | 'robo' | 'robo-fallido' | 'nadie-roba';

export type EstadoEmpate = 'ninguno' | 'pendiente' | 'compartida';

export interface Estado {
  fase: Fase;
  pausado: boolean;
  config: Config;
  equipos: Equipo[];
  /** Orden completo de turnos. Un desempate añade turnos al final. */
  ordenTurnos: string[];
  /** Posición actual dentro de `ordenTurnos`. */
  turno: number;
  canciones: Cancion[];
  /** Ids de canciones que ya han salido. */
  usadas: string[];
  prueba: Prueba | null;
  /** La canción de las pruebas de una sola canción. En Cronología es `null` y se usa `trio`. */
  cancionActual: Cancion | null;
  /** Las tres canciones a ordenar en la prueba de Cronología (vacío en las demás). */
  trio: Cancion[];
  ladronId: string | null;
  resultado: Resultado | null;
  historial: Apunte[];
  /** Veces que se han vuelto a barajar las canciones por haberse acabado. */
  rebarajadas: number;
  empate: EstadoEmpate;
  ganadores: string[];
}

/** Estado actual más los anteriores, para poder deshacer. */
export interface Partida {
  estado: Estado;
  pasado: Estado[];
}

export type Respuesta =
  /** Ids de las tres canciones, de la más antigua a la más nueva. */
  | { tipo: 'orden'; ids: string[] }
  | { tipo: 'decada'; decada: number }
  | { tipo: 'dj'; acierto: boolean };

export type Accion =
  | { tipo: 'empezar' }
  | { tipo: 'girar' }
  | { tipo: 'cambiarCancion' }
  | { tipo: 'empezarPrueba' }
  | { tipo: 'responder'; respuesta: Respuesta }
  | { tipo: 'tiempoAgotado' }
  | { tipo: 'robar'; equipoId: string }
  | { tipo: 'responderRobo'; respuesta: Respuesta }
  | { tipo: 'nadieRoba' }
  | { tipo: 'siguiente' }
  | { tipo: 'ajustarPuntos'; equipoId: string; delta: number }
  | { tipo: 'pausar' }
  | { tipo: 'reanudar' }
  | { tipo: 'resolverEmpate'; decision: 'compartida' | 'desempate' };

export type ResultadoAccion = { ok: true; partida: Partida } | { ok: false; error: string };

/** Devuelve un número en [0, 1). Se inyecta para que las reglas sean puras y comprobables. */
export type Azar = () => number;
