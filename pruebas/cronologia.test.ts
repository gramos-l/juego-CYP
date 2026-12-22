import { describe, expect, it } from 'vitest';
import { CANCIONES_POR_ORDEN, decadaDe, ordenCorrecto, porAnio, type Cancion } from '../juego';

const c = (id: string, anio: number): Cancion => ({ id, titulo: id, artista: id, anio });
const trio = [c('a', 1985), c('b', 1999), c('c', 2010)];

describe('ordenCorrecto', () => {
  it('acepta el orden de más antigua a más nueva', () => {
    expect(ordenCorrecto(trio, ['a', 'b', 'c'])).toBe(true);
  });
  it('rechaza cualquier otro orden cuando los años son distintos', () => {
    for (const orden of [['a', 'c', 'b'], ['b', 'a', 'c'], ['b', 'c', 'a'], ['c', 'a', 'b'], ['c', 'b', 'a']]) {
      expect(ordenCorrecto(trio, orden), orden.join()).toBe(false);
    }
  });
  it('si dos canciones son del mismo año vale cualquier orden entre ellas', () => {
    const empate = [c('a', 1990), c('b', 1990), c('c', 2000)];
    expect(ordenCorrecto(empate, ['a', 'b', 'c'])).toBe(true);
    expect(ordenCorrecto(empate, ['b', 'a', 'c'])).toBe(true);
    expect(ordenCorrecto(empate, ['a', 'c', 'b'])).toBe(false);
  });
  it('con las tres del mismo año todo orden es correcto', () => {
    const igual = [c('a', 1990), c('b', 1990), c('c', 1990)];
    expect(ordenCorrecto(igual, ['c', 'a', 'b'])).toBe(true);
  });
  it('devuelve null si la propuesta no son exactamente esas canciones', () => {
    expect(ordenCorrecto(trio, ['a', 'b'])).toBeNull();
    expect(ordenCorrecto(trio, ['a', 'b', 'c', 'a'])).toBeNull();
    expect(ordenCorrecto(trio, ['a', 'a', 'b'])).toBeNull();
    expect(ordenCorrecto(trio, ['a', 'b', 'x'])).toBeNull();
    expect(ordenCorrecto(trio, [])).toBeNull();
  });
});

describe('porAnio', () => {
  it('ordena sin modificar la lista original', () => {
    const desordenado = [trio[2]!, trio[0]!, trio[1]!];
    expect(porAnio(desordenado).map((x) => x.id)).toEqual(['a', 'b', 'c']);
    expect(desordenado.map((x) => x.id)).toEqual(['c', 'a', 'b']);
  });
});

describe('decadaDe', () => {
  it('redondea hacia abajo a la década', () => {
    expect(decadaDe(1980)).toBe(1980);
    expect(decadaDe(1989)).toBe(1980);
    expect(decadaDe(2003)).toBe(2000);
    expect(decadaDe(2025)).toBe(2020);
  });
});

it('se ordenan siempre tres canciones', () => {
  expect(CANCIONES_POR_ORDEN).toBe(3);
});
