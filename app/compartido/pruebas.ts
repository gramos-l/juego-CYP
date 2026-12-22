import type { Prueba } from '../../juego';

export interface InfoPrueba {
  nombre: string;
  /** Texto corto para la ruleta y los botones. */
  corto: string;
  /** Símbolo de apoyo: la prueba nunca se indica solo con el color. */
  icono: string;
  color: string;
  tinta: string;
  pregunta: string;
  /** Quién da por buena la respuesta. */
  valida: 'app' | 'dj';
}

// Colores del prototipo: un color por prueba.
export const INFO_PRUEBA: Record<Prueba, InfoPrueba> = {
  cronologia: { nombre: 'Cronología', corto: 'Cronología', icono: '⟷', color: '#1c46c4', tinta: '#ffffff', pregunta: '¿En qué hueco de vuestra línea va esta canción?', valida: 'app' },
  artista: { nombre: 'Artista', corto: 'Artista', icono: '♪', color: '#cf2424', tinta: '#ffffff', pregunta: '¿Quién canta?', valida: 'dj' },
  titulo: { nombre: 'Título', corto: 'Título', icono: 'Aa', color: '#ff8fbf', tinta: '#17130f', pregunta: '¿Cómo se llama la canción?', valida: 'dj' },
  decada: { nombre: 'Década', corto: 'Década', icono: '’80', color: '#ff7a1a', tinta: '#17130f', pregunta: '¿De qué década es?', valida: 'app' },
  continua: { nombre: 'Continúa la canción', corto: 'Continúa', icono: '…', color: '#fff8e4', tinta: '#17130f', pregunta: 'El DJ para la música. ¿Cómo sigue la letra?', valida: 'dj' },
};

export const DECADAS = [1950, 1960, 1970, 1980, 1990, 2000, 2010, 2020] as const;
export const nombreDecada = (d: number): string => `Años ${d}`;
