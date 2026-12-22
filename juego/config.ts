import { PRUEBAS, type Config, type Equipo } from './tipos';

export const CONFIG_POR_DEFECTO: Config = {
  pruebas: {
    cronologia: { activa: true, puntos: 2, segundos: 30 },
    artista: { activa: true, puntos: 1, segundos: 20 },
    titulo: { activa: true, puntos: 1, segundos: 20 },
    decada: { activa: true, puntos: 1, segundos: 15 },
    continua: { activa: true, puntos: 2, segundos: 25 },
  },
  rondas: 5,
  robo: true,
  puntosRobo: 1,
  segundosRobo: 10,
};

export const MIN_EQUIPOS = 2;
export const MAX_EQUIPOS = 8;
export const MIN_RONDAS = 1;
export const MAX_RONDAS = 30;
export const CANCIONES_INICIALES_POR_EQUIPO = 3;

/** Devuelve un texto de error, o null si todo es válido. */
export function validarConfig(config: Config): string | null {
  if (!Number.isInteger(config.rondas) || config.rondas < MIN_RONDAS || config.rondas > MAX_RONDAS) {
    return `Las rondas deben ser un entero entre ${MIN_RONDAS} y ${MAX_RONDAS}.`;
  }
  if (!PRUEBAS.some((p) => config.pruebas[p].activa)) {
    return 'Tiene que haber al menos una prueba activa.';
  }
  for (const prueba of PRUEBAS) {
    const { puntos, segundos } = config.pruebas[prueba];
    if (!Number.isInteger(puntos) || puntos < 0) return `Puntos no válidos en la prueba ${prueba}.`;
    if (!Number.isInteger(segundos) || segundos < 1) return `Segundos no válidos en la prueba ${prueba}.`;
  }
  if (!Number.isInteger(config.puntosRobo) || config.puntosRobo < 0) return 'Puntos de robo no válidos.';
  if (!Number.isInteger(config.segundosRobo) || config.segundosRobo < 1) return 'Segundos de robo no válidos.';
  return null;
}

export function validarEquipos(equipos: readonly Equipo[]): string | null {
  if (equipos.length < MIN_EQUIPOS || equipos.length > MAX_EQUIPOS) {
    return `Debe haber entre ${MIN_EQUIPOS} y ${MAX_EQUIPOS} equipos.`;
  }
  if (new Set(equipos.map((e) => e.id)).size !== equipos.length) return 'Hay equipos con el mismo id.';
  if (equipos.some((e) => e.nombre.trim() === '')) return 'Todos los equipos necesitan nombre.';
  return null;
}
