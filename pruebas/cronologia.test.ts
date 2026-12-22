import { describe, expect, it } from 'vitest';
import { decadaDe, huecoCorrecto, insertarEnHueco, insertarOrdenada, type Cancion } from '../juego';

const c = (id: string, anio: number): Cancion => ({ id, titulo: id, artista: id, anio });
const linea = [c('a', 1985), c('b', 1990), c('c', 2000)];

describe('huecoCorrecto', () => {
  it('acepta un año entre dos canciones', () => {
    expect(huecoCorrecto(linea, 1, 1988)).toBe(true);
    expect(huecoCorrecto(linea, 2, 1995)).toBe(true);
  });
  it('rechaza un año fuera de su hueco', () => {
    expect(huecoCorrecto(linea, 1, 1995)).toBe(false);
    expect(huecoCorrecto(linea, 2, 1988)).toBe(false);
  });
  it('acepta años iguales a los vecinos', () => {
    expect(huecoCorrecto(linea, 1, 1985)).toBe(true);
    expect(huecoCorrecto(linea, 1, 1990)).toBe(true);
    expect(huecoCorrecto(linea, 2, 1990)).toBe(true);
  });
  it('comprueba los extremos de la línea', () => {
    expect(huecoCorrecto(linea, 0, 1970)).toBe(true);
    expect(huecoCorrecto(linea, 0, 1985)).toBe(true);
    expect(huecoCorrecto(linea, 0, 1986)).toBe(false);
    expect(huecoCorrecto(linea, 3, 2000)).toBe(true);
    expect(huecoCorrecto(linea, 3, 2024)).toBe(true);
    expect(huecoCorrecto(linea, 3, 1999)).toBe(false);
  });
  it('rechaza huecos que no existen', () => {
    expect(huecoCorrecto(linea, -1, 1990)).toBe(false);
    expect(huecoCorrecto(linea, 4, 1990)).toBe(false);
    expect(huecoCorrecto(linea, 1.5, 1988)).toBe(false);
  });
  it('en una línea vacía solo existe el hueco 0', () => {
    expect(huecoCorrecto([], 0, 2000)).toBe(true);
    expect(huecoCorrecto([], 1, 2000)).toBe(false);
  });
});

describe('insertar', () => {
  it('insertarEnHueco no modifica la línea original', () => {
    const nueva = insertarEnHueco(linea, 1, c('x', 1988));
    expect(nueva.map((s) => s.id)).toEqual(['a', 'x', 'b', 'c']);
    expect(linea).toHaveLength(3);
  });
  it('insertarOrdenada mantiene el orden y deja las iguales detrás', () => {
    expect(insertarOrdenada(linea, c('x', 1990)).map((s) => s.id)).toEqual(['a', 'b', 'x', 'c']);
    expect(insertarOrdenada(linea, c('y', 1970))[0]?.id).toBe('y');
    expect(insertarOrdenada(linea, c('z', 2020)).at(-1)?.id).toBe('z');
  });
});

describe('decadaDe', () => {
  it('redondea hacia abajo a la década', () => {
    expect(decadaDe(1980)).toBe(1980);
    expect(decadaDe(1989)).toBe(1980);
    expect(decadaDe(2000)).toBe(2000);
    expect(decadaDe(2025)).toBe(2020);
  });
});
