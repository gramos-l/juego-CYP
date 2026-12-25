import type { Prueba } from '../../juego';

export interface InfoPrueba {
  nombre: string;
  /** Texto de la ruleta, en una o dos líneas (separadas por «\n»). La prueba nunca se indica solo con el color. */
  corto: string;
  color: string;
  tinta: string;
  /** Qué hay que hacer, tal como lo explica el juego (también en Pantalla). */
  descripcion: string;
  pregunta: string;
  /** Quién da por buena la respuesta. */
  valida: 'app' | 'dj';
}

// Verdes y granates, que se distinguen también por claridad y por nombre.
export const INFO_PRUEBA: Record<Prueba, InfoPrueba> = {
  cronologia: { nombre: 'Ordena por fecha', corto: 'Ordena\npor fecha', color: '#14573a', tinta: '#ffffff', descripcion: 'Ordena las 3 canciones por año, de la más antigua a la más nueva.', pregunta: 'Si acertáis el orden de las tres, ganáis los puntos.', valida: 'app' },
  artista: { nombre: 'Artista', corto: 'Artista', color: '#b3202a', tinta: '#ffffff', descripcion: 'Averigua quién canta.', pregunta: '¿Quién canta?', valida: 'dj' },
  titulo: { nombre: 'Nombre de la canción', corto: 'Nombre de\nla canción', color: '#fff8e8', tinta: '#1d1712', descripcion: 'Averigua el nombre.', pregunta: '¿Cómo se llama la canción?', valida: 'dj' },
  decada: { nombre: 'Año de la canción', corto: 'Año de\nla canción', color: '#2a7d50', tinta: '#ffffff', descripcion: 'Averigua la década.', pregunta: '¿De qué década es?', valida: 'app' },
  continua: { nombre: 'Continúa la canción...', corto: 'Continúa\nla canción...', color: '#7a1520', tinta: '#ffffff', descripcion: 'Demuestra que conoces la letra.', pregunta: 'El DJ para la música o lee un trozo de la letra. Cantad cómo sigue.', valida: 'dj' },
};

export const DECADAS = [1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020] as const;
export const nombreDecada = (d: number): string => `Años ${d}`;
