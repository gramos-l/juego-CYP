import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { entrar } from './ayudas';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { iniciarServidores, type Servidores } from '../servidor/app';
import { Aplicacion } from '../servidor/aplicacion';
import { MAX_BYTES_FOTO, limpiarJpeg } from '../servidor/imagen';

const CSV = readFileSync(new URL('../canciones.csv', import.meta.url), 'utf8');
const FOTO = readFileSync(new URL('./fixtures/foto.jpg', import.meta.url));
const ID = 'movil-foto-0001';

describe('limpieza del JPEG', () => {
  it('quita el EXIF y los comentarios pero conserva una imagen válida', () => {
    expect(FOTO.includes(Buffer.from('Exif'))).toBe(true); // la foto de prueba trae metadatos
    const r = limpiarJpeg(FOTO);
    if (!r.ok) throw new Error(r.error);
    expect(r.datos.includes(Buffer.from('Exif'))).toBe(false);
    expect(r.datos.includes(Buffer.from('JFIF'))).toBe(false);
    expect([r.ancho, r.alto]).toEqual([48, 32]);
    expect(r.datos.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(r.datos.subarray(-2)).toEqual(Buffer.from([0xff, 0xd9]));
    expect(limpiarJpeg(r.datos).ok).toBe(true); // el resultado también es válido
  });
  it('la imagen limpia se puede decodificar de verdad (sips la lee)', async () => {
    const { execFileSync } = await import('node:child_process');
    const { writeFileSync } = await import('node:fs');
    const dir = mkdtempSync(join(tmpdir(), 'ruleta-img-'));
    try {
      const r = limpiarJpeg(FOTO);
      if (!r.ok) throw new Error(r.error);
      writeFileSync(join(dir, 'a.jpg'), r.datos);
      const salida = execFileSync('sips', ['-g', 'pixelWidth', join(dir, 'a.jpg')]).toString();
      expect(salida).toMatch(/pixelWidth: 48/);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return; // sin `sips` (no es macOS): se omite
      throw e;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('rechaza lo que no es un JPEG, está truncado o es demasiado grande', () => {
    for (const malo of [Buffer.from('GIF89a....'), Buffer.from([0xff, 0xd8]), Buffer.alloc(0), 'texto', null, FOTO.subarray(0, 120), Buffer.from('<svg onload=alert(1)>')]) {
      expect(limpiarJpeg(malo).ok, String(malo)).toBe(false);
    }
    expect(limpiarJpeg(Buffer.alloc(MAX_BYTES_FOTO + 1, 0xff))).toEqual({ ok: false, error: 'La foto es demasiado grande.' });
  });
  it('rechaza imágenes con un lado de más de 1024 px', () => {
    const grande = Buffer.from(FOTO);
    const sof = grande.indexOf(Buffer.from([0xff, 0xc0]));
    grande.writeUInt16BE(4000, sof + 5); // alto
    expect(limpiarJpeg(grande).ok).toBe(false);
  });
});

describe('fotos en el servidor', () => {
  let raiz: string;
  let app: Aplicacion;
  let srv: Servidores;
  const J = (ruta: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${srv.puertoJugadores}${ruta}`, init);
  const subir = (cuerpo: Buffer | string, cabeceras: Record<string, string> = {}) =>
    J('/api/foto', { method: 'POST', body: typeof cuerpo === 'string' ? cuerpo : new Uint8Array(cuerpo), headers: { 'content-type': 'image/jpeg', 'x-jugador': ID, 'x-codigo': app.juego.sesion.codigo, ...cabeceras } });

  beforeEach(async () => {
    raiz = mkdtempSync(join(tmpdir(), 'ruleta-fotos-'));
    app = Aplicacion.abrir(raiz, { csvInicial: CSV });
    entrar(app.juego.sala, ID, 'Marta', 'e1');
    srv = await iniciarServidores({
      aplicacion: app, ips: () => ['127.0.0.1'], puertoControl: 0, puertoJugadores: 0, direccionJugadores: '127.0.0.1',
      limites: { entradas: [1000, 1000], mensajes: [1000, 1000] },
    });
  });
  afterEach(async () => {
    await srv.cerrar();
    app.cerrar();
    rmSync(raiz, { recursive: true, force: true });
  });

  it('sube, se sirve sin metadatos con identificador público, y se puede borrar', async () => {
    expect((await subir(FOTO)).status).toBe(200);
    const url = app.juego.mensajePantalla().jugadores[0]!.fotoUrl!;
    expect(url).toMatch(/^\/fotos\/[0-9a-f]{16}\.jpg\?v=1$/);
    expect(url).not.toContain(ID);
    const pedida = await J(url);
    expect(pedida.status).toBe(200);
    expect(pedida.headers.get('content-type')).toBe('image/jpeg');
    expect((await fetch(`http://127.0.0.1:${srv.puertoControl}${url}`)).status).toBe(200); // Pantalla también la ve
    expect(Buffer.from(await pedida.arrayBuffer()).includes(Buffer.from('Exif'))).toBe(false);

    expect((await J('/api/foto/borrar', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json', 'x-jugador': ID, 'x-codigo': app.juego.sesion.codigo } })).status).toBe(200);
    expect(app.juego.mensajePantalla().jugadores[0]!.fotoUrl).toBeNull();
    expect((await J(url)).status).toBe(404);
  });
  it('una foto nueva cambia la versión de la URL', async () => {
    await subir(FOTO);
    await subir(FOTO);
    expect(app.juego.mensajePantalla().jugadores[0]!.fotoUrl).toMatch(/v=2$/);
  });
  it('rechaza código o identificador falsos, tipos que no son JPEG y archivos que no lo son', async () => {
    expect((await subir(FOTO, { 'x-codigo': 'ZZZZ' })).status).toBe(403);
    expect((await subir(FOTO, { 'x-jugador': 'movil-desconocido' })).status).toBe(400);
    expect((await subir('GIF89a-no-soy-jpeg')).status).toBe(400);
    expect((await subir(FOTO, { 'content-type': 'text/html' })).status).toBeGreaterThanOrEqual(400);
    // El servidor corta una subida demasiado grande en cuanto lo sabe: el cliente ve un 413 o la conexión cerrada.
    const enorme = await subir(Buffer.alloc(MAX_BYTES_FOTO + 10, 1)).then((r) => r.status, () => 'cortada');
    expect([413, 'cortada']).toContain(enorme);
    expect(app.juego.mensajePantalla().jugadores[0]!.fotoUrl).toBeNull();
  });
  it('solo sirve nombres de 16 hexadecimales: no se escapa de la carpeta', async () => {
    for (const ruta of ['/fotos/..%2F..%2Fruleta.sqlite', '/fotos/ruleta.sqlite', '/fotos/abc.jpg', '/fotos/0123456789abcdef.jpg']) {
      expect((await J(ruta)).status, ruta).toBe(404);
    }
  });
  it('Control puede quitar la foto de alguien y quitar a la persona no deja archivo huérfano accesible', async () => {
    await subir(FOTO);
    const publico = app.juego.sala.obtener(ID)!.publico;
    expect(existsSync(join(app.rutas.fotos, `${publico}.jpg`))).toBe(true);
    const r = await fetch(`http://127.0.0.1:${srv.puertoControl}/api/control/sala/quitar-foto`, { method: 'POST', body: JSON.stringify({ jugadorId: ID }), headers: { 'content-type': 'application/json' } });
    expect(r.status).toBe(200);
    expect(existsSync(join(app.rutas.fotos, `${publico}.jpg`))).toBe(false);
    expect((await fetch(`http://127.0.0.1:${srv.puertoJugadores}/api/control/sala/quitar-foto`, { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } })).status).toBe(404);
  });
});
