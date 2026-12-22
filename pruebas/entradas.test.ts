import { describe, expect, it } from 'vitest';
import { validarAccion, validarIdAccion, validarIntento, validarRespuesta } from '../servidor/entradas';

describe('validarRespuesta', () => {
  it('acepta las tres formas válidas', () => {
    expect(validarRespuesta({ tipo: 'hueco', indice: 2 })).toEqual({ tipo: 'hueco', indice: 2 });
    expect(validarRespuesta({ tipo: 'decada', decada: 1990 })).toEqual({ tipo: 'decada', decada: 1990 });
    expect(validarRespuesta({ tipo: 'dj', acierto: false })).toEqual({ tipo: 'dj', acierto: false });
  });
  it('descarta campos de más', () => {
    expect(validarRespuesta({ tipo: 'hueco', indice: 1, puntos: 99 })).toEqual({ tipo: 'hueco', indice: 1 });
  });
  it('rechaza valores mal formados', () => {
    for (const x of [
      null, undefined, 'hueco', 42, [], {}, { tipo: 'hueco' }, { tipo: 'hueco', indice: -1 }, { tipo: 'hueco', indice: 1.5 },
      { tipo: 'hueco', indice: '1' }, { tipo: 'hueco', indice: 1e9 }, { tipo: 'hueco', indice: NaN },
      { tipo: 'decada', decada: 1995 }, { tipo: 'decada', decada: '1990' }, { tipo: 'decada', decada: 3000 },
      { tipo: 'dj', acierto: 'si' }, { tipo: 'dj' }, { tipo: 'otro' },
    ]) {
      expect(validarRespuesta(x), JSON.stringify(x)).toBeNull();
    }
  });
});

describe('validarIntento (móviles)', () => {
  it('acepta girar, robar y responder con hueco o década', () => {
    expect(validarIntento({ tipo: 'girar' })).toEqual({ tipo: 'girar' });
    expect(validarIntento({ tipo: 'robar' })).toEqual({ tipo: 'robar' });
    expect(validarIntento({ tipo: 'responder', respuesta: { tipo: 'decada', decada: 2000 } })).toEqual({
      tipo: 'responder',
      respuesta: { tipo: 'decada', decada: 2000 },
    });
    expect(validarIntento({ tipo: 'responderRobo', respuesta: { tipo: 'hueco', indice: 0 } })?.tipo).toBe('responderRobo');
  });
  it('un móvil no puede enviar acciones de Control', () => {
    for (const tipo of ['empezar', 'empezarPrueba', 'siguiente', 'pausar', 'nadieRoba', 'tiempoAgotado', 'cambiarCancion', 'deshacer']) {
      expect(validarIntento({ tipo }), tipo).toBeNull();
    }
    expect(validarIntento({ tipo: 'ajustarPuntos', equipoId: 'e1', delta: 100 })).toBeNull();
  });
  it('rechaza basura', () => {
    for (const x of [null, 'girar', 3, [], {}, { tipo: 'responder' }, { tipo: 'responder', respuesta: null }, { tipo: '__proto__' }]) {
      expect(validarIntento(x), JSON.stringify(x)).toBeNull();
    }
  });
});

describe('validarAccion (Control)', () => {
  it('acepta todas las acciones del motor', () => {
    for (const tipo of ['empezar', 'girar', 'cambiarCancion', 'empezarPrueba', 'tiempoAgotado', 'nadieRoba', 'siguiente', 'pausar', 'reanudar']) {
      expect(validarAccion({ tipo })).toEqual({ tipo });
    }
    expect(validarAccion({ tipo: 'robar', equipoId: 'e2' })).toEqual({ tipo: 'robar', equipoId: 'e2' });
    expect(validarAccion({ tipo: 'ajustarPuntos', equipoId: 'e1', delta: -3 })).toEqual({ tipo: 'ajustarPuntos', equipoId: 'e1', delta: -3 });
    expect(validarAccion({ tipo: 'resolverEmpate', decision: 'desempate' })).toEqual({ tipo: 'resolverEmpate', decision: 'desempate' });
    expect(validarAccion({ tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } })?.tipo).toBe('responder');
  });
  it('rechaza acciones mal formadas que harían fallar al motor', () => {
    for (const x of [
      null, 'siguiente', [], {}, { tipo: 'nueva' }, { tipo: 'robar' }, { tipo: 'robar', equipoId: 7 },
      { tipo: 'ajustarPuntos', equipoId: 'e1' }, { tipo: 'ajustarPuntos', equipoId: 'e1', delta: 1.5 },
      { tipo: 'ajustarPuntos', equipoId: 'e1', delta: 1e9 }, { tipo: 'resolverEmpate', decision: 'x' },
      { tipo: 'responder' }, { tipo: 'constructor' },
    ]) {
      expect(validarAccion(x), JSON.stringify(x)).toBeNull();
    }
  });
});

describe('validarIdAccion', () => {
  it('acepta ids sencillos y rechaza el resto', () => {
    expect(validarIdAccion('abc-123_x.y:z')).toBe('abc-123_x.y:z');
    for (const x of ['', 'a b', 'x'.repeat(65), 7, null, undefined, '<script>', "a'b"]) expect(validarIdAccion(x)).toBeNull();
  });
});
