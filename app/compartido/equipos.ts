export interface ColorEquipo {
  fondo: string;
  tinta: string;
}

// Todos con texto blanco y contraste mínimo de 4,5:1 (WCAG AA). El equipo siempre se identifica también por su nombre.
const COLORES: readonly ColorEquipo[] = [
  { fondo: '#1f3f7a', tinta: '#ffffff' },
  { fondo: '#b3202a', tinta: '#ffffff' },
  { fondo: '#1f7a4a', tinta: '#ffffff' },
  { fondo: '#7b2cbf', tinta: '#ffffff' },
  { fondo: '#b45309', tinta: '#ffffff' },
  { fondo: '#0e7490', tinta: '#ffffff' },
  { fondo: '#be185d', tinta: '#ffffff' },
  { fondo: '#3f3f46', tinta: '#ffffff' },
];

const SIN_EQUIPO: ColorEquipo = { fondo: '#7a4a26', tinta: '#ffffff' };

/** El color depende de la posición del equipo (e1, e2…), así es el mismo en todas las ventanas. */
export function colorDeEquipo(equipoId: string): ColorEquipo {
  if (equipoId === '') return SIN_EQUIPO;
  const n = Number(equipoId.replace(/\D/g, '')) || 1;
  return COLORES[(n - 1) % COLORES.length] as ColorEquipo;
}

export function iniciales(nombre: string): string {
  const letras = nombre.trim().split(/\s+/).slice(0, 2).map((p) => [...p][0] ?? '');
  return letras.join('').toUpperCase();
}
