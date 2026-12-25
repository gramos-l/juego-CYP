import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import QRCode from 'qrcode';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { iniciarServidores, type Servidores } from '../servidor/app';
import { Aplicacion } from '../servidor/aplicacion';
import { Red } from '../servidor/red';
import { pedir, sockets } from './clienteRed';

const CSV = readFileSync(new URL('../canciones.csv', import.meta.url), 'utf8');
let raiz: string;
let app: Aplicacion;
let srv: Servidores | undefined;
let ips: string[];

async function arrancar(conPaginas: boolean) {
  const control = join(raiz, 'dist', 'control');
  const jugador = join(raiz, 'dist', 'jugador');
  const pantalla = join(raiz, 'dist', 'pantalla');
  if (conPaginas) {
    mkdirSync(join(pantalla, 'assets'), { recursive: true });
    writeFileSync(join(pantalla, 'pantalla.html'), '<!doctype html><title>PANTALLA-IPAD</title>');
    writeFileSync(join(pantalla, 'assets', 'p.js'), 'console.log("pantalla")');
    mkdirSync(join(control, 'assets'), { recursive: true });
    mkdirSync(join(jugador, 'assets'), { recursive: true });
    writeFileSync(join(control, 'control.html'), '<!doctype html><title>CONTROL</title>');
    writeFileSync(join(control, 'pantalla.html'), '<!doctype html><title>PANTALLA</title>');
    writeFileSync(join(control, 'assets', 'c.js'), 'console.log("control")');
    writeFileSync(join(jugador, 'index.html'), '<!doctype html><title>JUGADOR</title>');
    writeFileSync(join(jugador, 'assets', 'j.js'), 'console.log("jugador")');
    writeFileSync(join(raiz, 'secreto.txt'), 'no debe salir');
  }
  app = Aplicacion.abrir(join(raiz, 'datos'), { csvInicial: CSV });
  srv = await iniciarServidores({
    aplicacion: app,
    red: new Red(() => ips),
    puertoControl: 0,
    puertoJugadores: 0,
    direccionJugadores: '127.0.0.1',
    estaticos: { control, jugador, pantalla },
  });
}

beforeEach(() => {
  raiz = mkdtempSync(join(tmpdir(), 'ruleta-est-'));
  ips = ['127.0.0.1'];
});
afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  await srv?.cerrar();
  srv = undefined;
  app?.cerrar();
  rmSync(raiz, { recursive: true, force: true });
});

const C = (ruta: string, metodo: 'GET' | 'POST' = 'GET', cuerpo?: unknown) => pedir(srv!.puertoControl, metodo, ruta, cuerpo);
const J = (ruta: string) => pedir(srv!.puertoJugadores, 'GET', ruta);

describe('páginas', () => {
  it('Control y Pantalla salen del puerto de Control; el jugador, del suyo', async () => {
    await arrancar(true);
    expect((await C('/')).cuerpo).toContain('CONTROL');
    expect((await C('/pantalla')).cuerpo).toContain('PANTALLA');
    expect((await J('/')).cuerpo).toContain('JUGADOR');
  });
  it('el puerto de los móviles no sirve las páginas ni el código de Control', async () => {
    await arrancar(true);
    expect((await J('/control.html')).estado).toBe(404);
    expect((await J('/assets/c.js')).estado).toBe(404);
    expect((await J('/pantalla/assets/c.js')).estado).toBe(404);
    expect((await J('/pantalla/control.html')).estado).toBe(404);
    expect((await J('/assets/j.js')).estado).toBe(200);
  });
  it('la Pantalla del iPad sale de su propia carpeta, nunca de la de Control', async () => {
    await arrancar(true);
    const r = await J('/pantalla');
    expect(r.estado).toBe(200);
    expect(r.cuerpo).toContain('PANTALLA-IPAD');
    expect(r.cuerpo).not.toContain('<title>PANTALLA</title>');
    expect((await J('/pantalla/assets/p.js')).estado).toBe(200);
    // En el Mac sigue siendo la de Control.
    expect((await C('/pantalla')).cuerpo).toContain('<title>PANTALLA</title>');
  });
  it('no se puede salir de la carpeta con rutas tramposas', async () => {
    await arrancar(true);
    for (const ruta of ['/../secreto.txt', '/..%2Fsecreto.txt', '/%2e%2e/secreto.txt', '/assets/../../secreto.txt', '/%2e%2e%2fsecreto.txt']) {
      const r = await J(ruta);
      expect(String(r.cuerpo), ruta).not.toContain('no debe salir');
      const c = await C(ruta);
      expect(String(c.cuerpo), ruta).not.toContain('no debe salir');
    }
  });
  it('si falta compilar, avisa en lugar de romperse', async () => {
    await arrancar(false);
    const r = await C('/');
    expect(r.estado).toBe(200);
    expect(r.cuerpo).toContain('npm run build');
    expect((await J('/')).cuerpo).toContain('npm run build');
  });
});

describe('cabeceras de seguridad', () => {
  it('todas las respuestas llevan CSP, nosniff y no permiten incrustarse', async () => {
    await arrancar(true);
    for (const [puerto, ruta] of [[srv!.puertoControl, '/'], [srv!.puertoControl, '/api/control/estado'], [srv!.puertoJugadores, '/'], [srv!.puertoJugadores, '/nada']] as const) {
      const r = await new Promise<Record<string, unknown>>((ok) => {
        import('node:http').then(({ request }) =>
          request({ host: '127.0.0.1', port: puerto, path: ruta }, (res) => {
            res.resume();
            ok(res.headers);
          }).end(),
        );
      });
      expect(String(r['content-security-policy']), ruta).toContain("script-src 'self'");
      expect(String(r['content-security-policy'])).toContain("frame-ancestors 'none'");
      expect(r['x-content-type-options']).toBe('nosniff');
      expect(r['x-frame-options']).toBe('DENY');
    }
  });
});

describe('IP y QR', () => {
  it('lista las IPs y deja elegir otra', async () => {
    ips = ['192.168.1.38', '10.8.0.2'];
    await arrancar(true);
    const r = await C('/api/control/red');
    expect(r.cuerpo).toMatchObject({ ips: ['192.168.1.38', '10.8.0.2'], elegida: '192.168.1.38', puertoJugadores: srv!.puertoJugadores });
    expect((await C('/api/control/red/elegir', 'POST', { ip: '10.8.0.2' })).estado).toBe(200);
    expect((await C('/api/control/red/elegir', 'POST', { ip: '8.8.8.8' })).estado).toBe(400);
    expect((await C('/api/control/red')).cuerpo.elegida).toBe('10.8.0.2');
  });
  it('el QR codifica la IP, el puerto y el código de sala', async () => {
    ips = ['192.168.1.38'];
    await arrancar(true);
    const esperado = await QRCode.toString(`http://192.168.1.38:${srv!.puertoJugadores}/?c=${app.juego.sesion.codigo}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    const r = await C('/api/control/qr.svg');
    expect(r.estado).toBe(200);
    expect(r.cuerpo).toBe(esperado);
  });
  it('si cambia la IP el QR se actualiza y se avisa una vez', async () => {
    ips = ['192.168.1.38'];
    await arrancar(true);
    ips = ['10.0.0.9'];
    const r = await C('/api/control/red');
    expect(r.cuerpo).toMatchObject({ elegida: '10.0.0.9', cambio: true });
    expect(r.cuerpo.aviso).toMatch(/192\.168\.1\.38/);
    expect((await C('/api/control/red')).cuerpo.cambio).toBe(false);
    const qr = await C('/api/control/qr.svg');
    expect(qr.cuerpo).toBe(await QRCode.toString(`http://10.0.0.9:${srv!.puertoJugadores}/?c=${app.juego.sesion.codigo}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }));
  });
  it('Pantalla puede leer la dirección sin llevarse el aviso de Control', async () => {
    ips = ['192.168.1.38'];
    await arrancar(true);
    ips = ['10.0.0.9'];
    expect((await C('/api/control/red?consumir=0')).cuerpo).toMatchObject({ elegida: '10.0.0.9', cambio: true });
    expect((await C('/api/control/red')).cuerpo.aviso).toMatch(/192\.168\.1\.38/);
  });
  it('sin red no hay QR', async () => {
    ips = [];
    await arrancar(true);
    expect((await C('/api/control/qr.svg')).estado).toBe(404);
  });
  it('el código del QR cambia con cada partida nueva', async () => {
    ips = ['192.168.1.38'];
    await arrancar(true);
    const antes = (await C('/api/control/qr.svg')).cuerpo;
    await C('/api/control/partida/nueva', 'POST', { equipos: ['A', 'B'] });
    expect((await C('/api/control/qr.svg')).cuerpo).not.toBe(antes);
  });
  it('las rutas de red de Control no existen en el puerto de los móviles', async () => {
    await arrancar(true);
    expect((await J('/api/control/red')).estado).toBe(404);
    expect((await J('/api/control/qr.svg')).estado).toBe(404);
  });
});
