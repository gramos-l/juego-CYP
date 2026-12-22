import { describe, expect, it } from 'vitest';
import {
  RELOJ_PARADO,
  aceptaRespuestasDeMoviles,
  agotado,
  enUltimosSegundos,
  iniciar,
  pausar,
  reanudar,
  restanteMs,
  segundosVisibles,
  sumar,
} from '../servidor/reloj';

const T0 = 1_000_000;

describe('reloj', () => {
  it('cuenta atrás con la hora del Mac', () => {
    const r = iniciar(30, T0);
    expect(restanteMs(r, T0)).toBe(30_000);
    expect(restanteMs(r, T0 + 12_500)).toBe(17_500);
    expect(segundosVisibles(r, T0 + 12_500)).toBe(18); // hacia arriba
  });
  it('se agota exactamente a cero y nunca baja de cero', () => {
    const r = iniciar(20, T0);
    expect(agotado(r, T0 + 19_999)).toBe(false);
    expect(agotado(r, T0 + 20_000)).toBe(true);
    expect(restanteMs(r, T0 + 99_000)).toBe(0);
    expect(segundosVisibles(r, T0 + 19_999)).toBe(1);
    expect(segundosVisibles(r, T0 + 20_000)).toBe(0);
  });
  it('pausar congela el tiempo y reanudar sigue desde ahí', () => {
    let r = iniciar(30, T0);
    r = pausar(r, T0 + 10_000);
    expect(restanteMs(r, T0 + 500_000)).toBe(20_000); // da igual cuánto pase en pausa
    expect(agotado(r, T0 + 500_000)).toBe(false);
    r = reanudar(r, T0 + 500_000);
    expect(restanteMs(r, T0 + 505_000)).toBe(15_000);
  });
  it('pausar o reanudar sin sentido no hace nada', () => {
    expect(pausar(RELOJ_PARADO, T0)).toBe(RELOJ_PARADO);
    expect(reanudar(RELOJ_PARADO, T0)).toBe(RELOJ_PARADO);
    const corriendo = iniciar(10, T0);
    expect(reanudar(corriendo, T0)).toBe(corriendo);
  });
  it('sumar 10 segundos mientras corre, en pausa y ya agotado', () => {
    const corriendo = sumar(iniciar(20, T0), 10, T0 + 5_000);
    expect(restanteMs(corriendo, T0 + 5_000)).toBe(25_000);

    const enPausa = sumar(pausar(iniciar(20, T0), T0 + 5_000), 10, T0 + 6_000);
    expect(restanteMs(enPausa, T0 + 99_999)).toBe(25_000);

    // Agotado hace 3 s: +10 s da 10 s desde ahora, no 7.
    const tarde = sumar(iniciar(20, T0), 10, T0 + 23_000);
    expect(restanteMs(tarde, T0 + 23_000)).toBe(10_000);
    expect(agotado(tarde, T0 + 23_000)).toBe(false);
  });
  it('no modifica el reloj original', () => {
    const r = iniciar(20, T0);
    const copia = structuredClone(r);
    pausar(r, T0 + 1000);
    sumar(r, 10, T0 + 1000);
    expect(r).toEqual(copia);
  });
  it('un reloj parado no está agotado ni suma', () => {
    expect(agotado(RELOJ_PARADO, T0)).toBe(false);
    expect(restanteMs(RELOJ_PARADO, T0)).toBe(0);
    expect(sumar(RELOJ_PARADO, 10, T0)).toBe(RELOJ_PARADO);
  });
  it('los móviles solo responden con el reloj corriendo', () => {
    const r = iniciar(20, T0);
    expect(aceptaRespuestasDeMoviles(r, T0 + 1000)).toBe(true);
    expect(aceptaRespuestasDeMoviles(r, T0 + 20_000)).toBe(false); // agotado
    expect(aceptaRespuestasDeMoviles(pausar(r, T0 + 1000), T0 + 1000)).toBe(false); // en pausa
    expect(aceptaRespuestasDeMoviles(RELOJ_PARADO, T0)).toBe(false);
  });
  it('avisa en los últimos 5 segundos y no antes ni después', () => {
    const r = iniciar(20, T0);
    expect(enUltimosSegundos(r, T0 + 14_000)).toBe(false);
    expect(enUltimosSegundos(r, T0 + 15_000)).toBe(true);
    expect(enUltimosSegundos(r, T0 + 19_999)).toBe(true);
    expect(enUltimosSegundos(r, T0 + 20_000)).toBe(false);
    expect(enUltimosSegundos(RELOJ_PARADO, T0)).toBe(false);
  });
});
