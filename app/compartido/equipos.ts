export interface ColorEquipo {
  fondo: string;
  tinta: string;
}

// Todos con texto blanco y contraste mínimo de 4,5:1 (WCAG AA). El equipo siempre se identifica también por su nombre.
const COLORES: readonly ColorEquipo[] = [
  { fondo: '#1c46c4', tinta: '#ffffff' },
  { fondo: '#cf2424', tinta: '#ffffff' },
  { fondo: '#0f7a4a', tinta: '#ffffff' },
  { fondo: '#7b2cbf', tinta: '#ffffff' },
  { fondo: '#b45309', tinta: '#ffffff' },
  { fondo: '#0e7490', tinta: '#ffffff' },
  { fondo: '#be185d', tinta: '#ffffff' },
  { fondo: '#3f3f46', tinta: '#ffffff' },
];

/** El color depende de la posición del equipo (e1, e2…), así es el mismo en todas las ventanas. */
export function colorDeEquipo(equipoId: string): ColorEquipo {
  const n = Number(equipoId.replace(/\D/g, '')) || 1;
  return COLORES[(n - 1) % COLORES.length] as ColorEquipo;
}

export function iniciales(nombre: string): string {
  const letras = nombre.trim().split(/\s+/).slice(0, 2).map((p) => [...p][0] ?? '');
  return letras.join('').toUpperCase();
}
