import { describe, expect, it } from 'vitest';
import { Limitador, codigoCoincide, hostValido, hostsPermitidos, origenValido } from '../servidor/seguridad';

const permitidos = hostsPermitidos(4000, ['192.168.1.20']);

describe('Host y Origin', () => {
  it('acepta los hosts propios con su puerto', () => {
    for (const h of ['192.168.1.20:4000', '127.0.0.1:4000', 'localhost:4000', 'LOCALHOST:4000']) {
      expect(hostValido(h, permitidos), h).toBe(true);
    }
  });
  it('rechaza otros hosts, otros puertos y la ausencia de Host', () => {
    for (const h of ['evil.com', 'evil.com:4000', '192.168.1.20:4001', '192.168.1.99:4000', '192.168.1.20', undefined]) {
      expect(hostValido(h, permitidos), String(h)).toBe(false);
    }
  });
  it('el Origin debe ser uno de los hosts propios', () => {
    expect(origenValido('http://192.168.1.20:4000', permitidos)).toBe(true);
    expect(origenValido('http://localhost:4000', permitidos)).toBe(true);
    expect(origenValido(undefined, permitidos)).toBe(true);
  });
  it('rechaza orígenes ajenos, https, nulos y mal formados', () => {
    for (const o of ['http://evil.com', 'http://evil.com:4000', 'https://192.168.1.20:4000', 'null', 'no es una url', '']) {
      expect(origenValido(o, permitidos), o).toBe(false);
    }
  });
  it('un dominio que empieza igual que el host no engaña', () => {
    expect(origenValido('http://192.168.1.20:4000.evil.com', permitidos)).toBe(false);
    expect(origenValido('http://localhost:4000@evil.com', permitidos)).toBe(false);
  });
});

describe('código de sala', () => {
  it('compara sin distinguir mayúsculas ni espacios en los extremos', () => {
    expect(codigoCoincide('abcd', 'ABCD')).toBe(true);
    expect(codigoCoincide(' ABCD ', 'ABCD')).toBe(true);
  });
  it('rechaza otros códigos, longitudes distintas y tipos que no son texto', () => {
    expect(codigoCoincide('ABCE', 'ABCD')).toBe(false);
    expect(codigoCoincide('ABC', 'ABCD')).toBe(false);
    expect(codigoCoincide('ABCDE', 'ABCD')).toBe(false);
    expect(codigoCoincide(undefined, 'ABCD')).toBe(false);
    expect(codigoCoincide(1234, 'ABCD')).toBe(false);
    expect(codigoCoincide(['ABCD'], 'ABCD')).toBe(false);
  });
});

describe('limitador', () => {
  it('deja pasar la ráfaga y luego corta', () => {
    let t = 0;
    const l = new Limitador(5, 1, () => t);
    expect(Array.from({ length: 5 }, () => l.permitir('a')).every(Boolean)).toBe(true);
    expect(l.permitir('a')).toBe(false);
  });
  it('se recupera con el tiempo', () => {
    let t = 0;
    const l = new Limitador(2, 1, () => t);
    l.permitir('a');
    l.permitir('a');
    expect(l.permitir('a')).toBe(false);
    t = 1000;
    expect(l.permitir('a')).toBe(true);
    expect(l.permitir('a')).toBe(false);
  });
  it('cada clave tiene su cubo: 40 móviles distintos no se bloquean entre sí', () => {
    const l = new Limitador(3, 0.1, () => 0);
    for (let i = 0; i < 40; i++) {
      for (let k = 0; k < 3; k++) expect(l.permitir(`192.168.1.${i}`)).toBe(true);
    }
    expect(l.permitir('192.168.1.0')).toBe(false);
  });
  it('disponibles consulta sin gastar', () => {
    let t = 0;
    const l = new Limitador(3, 1, () => t);
    expect(l.disponibles('a')).toBe(3);
    l.permitir('a');
    expect(l.disponibles('a')).toBe(2);
    expect(l.disponibles('a')).toBe(2);
    t = 10_000;
    expect(l.disponibles('a')).toBe(3);
  });
  it('no supera la capacidad aunque pase mucho tiempo', () => {
    let t = 0;
    const l = new Limitador(2, 10, () => t);
    t = 1_000_000;
    expect(l.permitir('a')).toBe(true);
    expect(l.permitir('a')).toBe(true);
    expect(l.permitir('a')).toBe(false);
  });
  it('el mapa no crece sin límite', () => {
    const l = new Limitador(1, 1000, () => 0);
    for (let i = 0; i < 6000; i++) l.permitir(`ip-${i}`, 0);
    expect(l.permitir('otra')).toBe(true);
  });
});
