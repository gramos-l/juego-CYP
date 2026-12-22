/*
 * Cronómetro del turno. Manda el reloj del Mac: aquí solo se guarda cuándo termina,
 * y la hora actual se pasa siempre como argumento (así se prueba sin esperar).
 *
 * Todas las funciones devuelven un reloj nuevo y no modifican el anterior.
 */

export type Reloj =
  | { estado: 'parado' }
  | { estado: 'corriendo'; terminaEn: number }
  | { estado: 'pausado'; restanteMs: number };

export const RELOJ_PARADO: Reloj = { estado: 'parado' };

/** Segundos que se añaden con el botón "+10". */
export const SEGUNDOS_EXTRA = 10;

export function iniciar(segundos: number, ahora: number): Reloj {
  return { estado: 'corriendo', terminaEn: ahora + Math.max(0, segundos) * 1000 };
}

/** Milisegundos que faltan (nunca negativo). Un reloj parado devuelve 0. */
export function restanteMs(reloj: Reloj, ahora: number): number {
  switch (reloj.estado) {
    case 'parado':
      return 0;
    case 'pausado':
      return reloj.restanteMs;
    case 'corriendo':
      return Math.max(0, reloj.terminaEn - ahora);
  }
}

/** Segundos que se muestran: se redondea hacia arriba, así "0" solo sale al agotarse. */
export function segundosVisibles(reloj: Reloj, ahora: number): number {
  return Math.ceil(restanteMs(reloj, ahora) / 1000);
}

/** ¿Ha llegado a cero? Un reloj parado o pausado no cuenta como agotado. */
export function agotado(reloj: Reloj, ahora: number): boolean {
  return reloj.estado === 'corriendo' && ahora >= reloj.terminaEn;
}

export function pausar(reloj: Reloj, ahora: number): Reloj {
  if (reloj.estado !== 'corriendo') return reloj;
  return { estado: 'pausado', restanteMs: restanteMs(reloj, ahora) };
}

export function reanudar(reloj: Reloj, ahora: number): Reloj {
  if (reloj.estado !== 'pausado') return reloj;
  return { estado: 'corriendo', terminaEn: ahora + reloj.restanteMs };
}

/** Suma tiempo. También sirve si ya se agotó: el reloj vuelve a correr desde ahora. */
export function sumar(reloj: Reloj, segundos: number, ahora: number): Reloj {
  const extra = Math.max(0, segundos) * 1000;
  switch (reloj.estado) {
    case 'parado':
      return reloj;
    case 'pausado':
      return { estado: 'pausado', restanteMs: reloj.restanteMs + extra };
    case 'corriendo':
      return { estado: 'corriendo', terminaEn: Math.max(reloj.terminaEn, ahora) + extra };
  }
}

/** ¿Debe un móvil poder responder ahora? Solo con el reloj corriendo y sin agotar. */
export function aceptaRespuestasDeMoviles(reloj: Reloj, ahora: number): boolean {
  return reloj.estado === 'corriendo' && !agotado(reloj, ahora);
}

/** Aviso de "últimos 5 segundos". */
export function enUltimosSegundos(reloj: Reloj, ahora: number, umbral = 5): boolean {
  if (reloj.estado === 'parado') return false;
  const ms = restanteMs(reloj, ahora);
  return ms > 0 && ms <= umbral * 1000;
}
