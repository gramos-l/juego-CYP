import { describe, expect, it } from 'vitest';
import { Red, ordenarIps } from '../servidor/red';

describe('ordenarIps', () => {
  it('prefiere 192.168.x, luego 10.x y 172.16-31, y deja al final lo raro', () => {
    expect(ordenarIps(['169.254.3.4', '172.20.1.1', '10.0.0.7', '192.168.1.38', '100.64.0.2'])).toEqual([
      '192.168.1.38', '10.0.0.7', '172.20.1.1', '100.64.0.2', '169.254.3.4',
    ]);
  });
});

describe('Red', () => {
  it('elige sola la IP más probable y arma la dirección con el puerto', () => {
    const red = new Red(() => ['10.8.0.2', '192.168.1.38'], 4000);
    const e = red.estado();
    expect(e.elegida).toBe('192.168.1.38');
    expect(e.url).toBe('http://192.168.1.38:4000');
    expect(e.cambio).toBe(false);
  });
  it('el QR lleva IP, puerto y código, y nunca localhost', () => {
    const red = new Red(() => ['192.168.1.38'], 4001);
    expect(red.urlDeEntrada('AB3D')).toBe('http://192.168.1.38:4001/?c=AB3D');
    expect(red.urlDeEntrada('AB3D')).not.toContain('localhost');
  });
  it('se puede elegir otra IP a mano, y solo una que exista', () => {
    const red = new Red(() => ['192.168.1.38', '10.8.0.2'], 4000);
    expect(red.elegir('10.8.0.2')).toEqual({ ok: true });
    expect(red.estado().elegida).toBe('10.8.0.2');
    expect(red.elegir('8.8.8.8').ok).toBe(false);
    expect(red.elegir(undefined).ok).toBe(false);
    expect(red.elegir('127.0.0.1').ok).toBe(false);
    expect(red.estado().elegida).toBe('10.8.0.2');
  });
  it('si la IP elegida desaparece, pasa a otra y avisa una sola vez', () => {
    let ips = ['192.168.1.38', '10.8.0.2'];
    const red = new Red(() => ips, 4000);
    red.elegir('192.168.1.38');
    ips = ['10.8.0.2'];
    const e = red.estado();
    expect(e.elegida).toBe('10.8.0.2');
    expect(e.cambio).toBe(true);
    expect(e.aviso).toMatch(/192\.168\.1\.38.*10\.8\.0\.2/);
    expect(red.estado().cambio).toBe(false);
    expect(red.estado().aviso).toBeNull();
  });
  it('sin red avisa, y cuando vuelve se recupera sola', () => {
    let ips = ['192.168.1.38'];
    const red = new Red(() => ips, 4000);
    ips = [];
    const sin = red.estado();
    expect(sin.elegida).toBeNull();
    expect(sin.url).toBeNull();
    expect(sin.aviso).toMatch(/no hay ninguna red/);
    expect(red.urlDeEntrada('AAAA')).toBeNull();
    ips = ['192.168.5.5'];
    const con = red.estado();
    expect(con.elegida).toBe('192.168.5.5');
    expect(con.cambio).toBe(true);
  });
  it('una elección manual válida se mantiene aunque aparezcan redes mejores', () => {
    let ips = ['172.16.0.9'];
    const red = new Red(() => ips, 4000);
    red.elegir('172.16.0.9');
    ips = ['192.168.1.38', '172.16.0.9'];
    expect(red.estado().elegida).toBe('172.16.0.9');
  });
  it('estado(false) lee sin consumir el aviso', () => {
    let ips = ['192.168.1.38', '10.8.0.2'];
    const red = new Red(() => ips, 4000);
    red.elegir('192.168.1.38');
    ips = ['10.8.0.2'];
    expect(red.estado(false)).toMatchObject({ elegida: '10.8.0.2', cambio: true });
    expect(red.estado(false).aviso).toMatch(/ya no está disponible/);
    expect(red.estado().aviso).toMatch(/ya no está disponible/); // Control todavía lo recibe
    expect(red.estado().aviso).toBeNull();
  });
  it('ips() no consume el aviso de cambio', () => {
    let ips = ['192.168.1.38', '10.8.0.2'];
    const red = new Red(() => ips, 4000);
    red.elegir('192.168.1.38');
    ips = ['10.8.0.2'];
    expect(red.ips()).toEqual(['10.8.0.2']);
    expect(red.estado().aviso).toMatch(/ya no está disponible/); // sigue ahí para quien lo consulte
  });
  it('el puerto se puede fijar después de arrancar', () => {
    const red = new Red(() => ['192.168.1.38']);
    red.fijarPuerto(4005);
    expect(red.estado().url).toBe('http://192.168.1.38:4005');
  });
});
