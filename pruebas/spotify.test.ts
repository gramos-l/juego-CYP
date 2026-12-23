import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Aplicacion } from '../servidor/aplicacion';
import { iniciarServidores, type Servidores } from '../servidor/app';
import { ControlSpotify, uriSpotify } from '../servidor/spotify';
import { pedir, sockets } from './clienteRed';

const CSV = readFileSync(new URL('../canciones.csv', import.meta.url), 'utf8');

describe('uriSpotify', () => {
  it('saca la pista del enlace', () => {
    expect(uriSpotify({ titulo: 'T', artista: 'A', enlace: 'https://open.spotify.com/track/1KPuohcXPmJYQfdyg9zKmR' })).toBe('spotify:track:1KPuohcXPmJYQfdyg9zKmR');
    expect(uriSpotify({ titulo: 'T', artista: 'A', enlace: 'https://open.spotify.com/intl-es/track/1KPuohcXPmJYQfdyg9zKmR?si=abc' })).toBe('spotify:track:1KPuohcXPmJYQfdyg9zKmR');
  });
  it('sin enlace de pista, o con uno de álbum, hace una búsqueda codificada', () => {
    expect(uriSpotify({ titulo: 'Hung Up', artista: 'Madonna', enlace: null })).toBe('spotify:search:Hung%20Up%20Madonna');
    expect(uriSpotify({ titulo: 'X', artista: 'Y', enlace: 'https://open.spotify.com/album/1KPuohcXPmJYQfdyg9zKmR' })).toBe('spotify:search:X%20Y');
  });
  it('un título con comillas o barras no puede salirse del texto del script', () => {
    const uri = uriSpotify({ titulo: 'He said "hi" \\ now', artista: '" & do shell script "x', enlace: null });
    expect(uri).toMatch(/^spotify:search:[A-Za-z0-9%._~!*'()-]+$/);
    expect(uri).not.toContain('"');
    expect(uri).not.toContain('\\');
  });
});

describe('ControlSpotify', () => {
  const montar = (respuesta: string | Error = '') => {
    const scripts: string[] = [];
    const control = new ControlSpotify(async (s) => {
      scripts.push(s);
      if (respuesta instanceof Error) throw respuesta;
      return respuesta;
    });
    return { control, scripts };
  };

  it('reproduce una pista concreta con play track', async () => {
    const { control, scripts } = montar();
    expect(await control.reproducir({ titulo: 'T', artista: 'A', enlace: 'https://open.spotify.com/track/1KPuohcXPmJYQfdyg9zKmR' })).toEqual({ ok: true });
    expect(scripts).toEqual(['tell application "Spotify" to play track "spotify:track:1KPuohcXPmJYQfdyg9zKmR"']);
  });
  it('una canción sin pista solo abre la búsqueda', async () => {
    const { control, scripts } = montar();
    await control.reproducir({ titulo: 'Hung Up', artista: 'Madonna', enlace: null });
    expect(scripts).toEqual(['open location "spotify:search:Hung%20Up%20Madonna"']);
  });
  it('pausa, reanuda, alterna, siguiente y anterior', async () => {
    const { control, scripts } = montar();
    for (const o of ['pausar', 'reanudar', 'alternar', 'siguiente', 'anterior'] as const) await control.orden(o);
    expect(scripts).toEqual([
      'tell application "Spotify" to pause', 'tell application "Spotify" to play', 'tell application "Spotify" to playpause',
      'tell application "Spotify" to next track', 'tell application "Spotify" to previous track',
    ]);
  });
  it('el volumen solo admite enteros de 0 a 100', async () => {
    const { control, scripts } = montar();
    expect(await control.volumen(40)).toEqual({ ok: true });
    for (const v of [-1, 101, 40.5, NaN]) expect((await control.volumen(v)).ok, String(v)).toBe(false);
    expect(scripts).toEqual(['tell application "Spotify" to set sound volume to 40']);
  });
  it('lee el estado', async () => {
    expect(await montar('playing\tAnother One Bites the Dust · Queen\t55').control.estado()).toEqual({
      ok: true, datos: { estado: 'reproduciendo', pista: 'Another One Bites the Dust · Queen', volumen: 55 },
    });
    expect((await montar('paused\tX · Y\t10').control.estado())).toMatchObject({ datos: { estado: 'pausado' } });
    expect((await montar('stopped\t\t10').control.estado())).toMatchObject({ datos: { estado: 'parado', pista: '' } });
    expect((await montar('cerrado\t\t0').control.estado())).toMatchObject({ datos: { estado: 'cerrado' } });
  });
  it('traduce los fallos de macOS a un aviso que se puede seguir', async () => {
    const permiso = await montar(new Error('execution error: Not authorized to send Apple events to Spotify. (-1743)')).control.orden('pausar');
    expect(!permiso.ok && permiso.error).toMatch(/Automatización/);
    const cerrada = await montar(new Error('Application isn’t running. (-600)')).control.orden('pausar');
    expect(!cerrada.ok && cerrada.error).toMatch(/Spotify/);
    const raro = await montar(new Error('/Users/alguien/secreto: cosa rara')).control.orden('pausar');
    expect(!raro.ok && raro.error).toBe('No se pudo controlar Spotify.');
  });
});

describe('rutas del mando de Spotify', () => {
  let raiz: string;
  let app: Aplicacion;
  let srv: Servidores;
  let scripts: string[];

  beforeEach(async () => {
    raiz = mkdtempSync(join(tmpdir(), 'ruleta-spotify-'));
    scripts = [];
    app = Aplicacion.abrir(raiz, { csvInicial: CSV, ejecutorSpotify: async (s) => { scripts.push(s); return 'playing\tT · A\t70'; } });
    srv = await iniciarServidores({
      aplicacion: app, ips: () => ['127.0.0.1'], puertoControl: 0, puertoJugadores: 0, direccionJugadores: '127.0.0.1',
      limites: { entradas: [1000, 1000], mensajes: [1000, 1000] },
    });
  });
  afterEach(async () => {
    for (const s of sockets.splice(0)) s.terminate();
    await srv.cerrar();
    app.cerrar();
    rmSync(raiz, { recursive: true, force: true });
  });
  const C = (metodo: 'GET' | 'POST', ruta: string, cuerpo?: unknown) => pedir(srv.puertoControl, metodo, ruta, cuerpo);

  it('no existen en el puerto de los móviles', async () => {
    expect((await pedir(srv.puertoJugadores, 'POST', '/api/control/spotify', { orden: 'pausar' })).estado).toBe(404);
    expect((await pedir(srv.puertoJugadores, 'GET', '/api/control/spotify/estado')).estado).toBe(404);
  });
  it('reproduce una canción del catálogo por su id', async () => {
    const primera = app.catalogo.listar()[0]!;
    const r = await C('POST', '/api/control/spotify', { orden: 'reproducir', id: primera.id });
    expect(r.estado).toBe(200);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toMatch(/^(tell application "Spotify" to play track "spotify:track:[A-Za-z0-9]{22}"|open location "spotify:search:.+")$/);
  });
  it('rechaza órdenes inventadas, ids que no existen y cuerpos raros sin ejecutar nada', async () => {
    for (const cuerpo of [{ orden: 'borrar' }, { orden: 'reproducir', id: 99999999 }, { orden: 'reproducir' }, { orden: 'volumen', volumen: 500 }, 'hola', null]) {
      expect((await C('POST', '/api/control/spotify', cuerpo)).estado, JSON.stringify(cuerpo)).toBeGreaterThanOrEqual(400);
    }
    expect(scripts).toEqual([]);
  });
  it('pausa y devuelve el estado', async () => {
    expect((await C('POST', '/api/control/spotify', { orden: 'pausar' })).estado).toBe(200);
    const e = await C('GET', '/api/control/spotify/estado');
    expect(e.estado).toBe(200);
    expect(e.cuerpo).toMatchObject({ ok: true, datos: { estado: 'reproduciendo', volumen: 70 } });
  });
});

describe('Spotify sigue a la canción de la partida', () => {
  let raiz: string;
  let app: Aplicacion;
  let srv: Servidores;
  let scripts: string[];
  let sonando: boolean;

  const montar = async (spotifyAutomatico: boolean) => {
    raiz = mkdtempSync(join(tmpdir(), 'ruleta-spotify-auto-'));
    scripts = [];
    sonando = false;
    app = Aplicacion.abrir(raiz, {
      csvInicial: CSV,
      ejecutorSpotify: async (s) => {
        scripts.push(s);
        if (s.includes('play track') || s.startsWith('open location')) sonando = true;
        return `${sonando ? 'playing' : 'paused'}\tT · A\t70`;
      },
    });
    srv = await iniciarServidores({
      aplicacion: app, ips: () => ['127.0.0.1'], puertoControl: 0, puertoJugadores: 0, direccionJugadores: '127.0.0.1',
      limites: { entradas: [1000, 1000], mensajes: [1000, 1000] }, spotifyAutomatico,
    });
  };
  afterEach(async () => {
    for (const s of sockets.splice(0)) s.terminate();
    await srv.cerrar();
    app.cerrar();
    rmSync(raiz, { recursive: true, force: true });
  });

  let n = 0;
  const accion = (a: Record<string, unknown>) => pedir(srv.puertoControl, 'POST', '/api/control/accion', { id: `t${++n}`, accion: a });
  /** La canción que debería estar sonando: la actual, o la primera del trío en Cronología. */
  const esperada = () => {
    const e = app.juego.partida.estado;
    const c = e.prueba === 'cronologia' ? e.trio[0]! : e.cancionActual!;
    return uriSpotify(app.catalogo.obtener(Number(c.id.slice(1)))!);
  };
  const reproducciones = () => scripts.filter((s) => s.includes('play track') || s.startsWith('open location'));

  it('al pulsar «Poner la canción y empezar» suena la canción de la prueba', async () => {
    await montar(true);
    await accion({ tipo: 'empezar' });
    await accion({ tipo: 'girar' });
    expect(reproducciones()).toEqual([]); // girar no pone música
    await accion({ tipo: 'empezarPrueba' });
    expect(reproducciones()).toHaveLength(1);
    expect(reproducciones()[0]).toContain(esperada());
  });
  it('al cambiar de canción durante la prueba, Spotify cambia a la nueva', async () => {
    await montar(true);
    await accion({ tipo: 'empezar' });
    await accion({ tipo: 'girar' });
    await accion({ tipo: 'empezarPrueba' });
    await accion({ tipo: 'cambiarCancion' });
    expect(reproducciones()).toHaveLength(2);
    expect(reproducciones()[1]).toContain(esperada());
  });
  it('al cambiar antes de empezar, solo cambia si ya estaba sonando algo', async () => {
    await montar(true);
    await accion({ tipo: 'empezar' });
    await accion({ tipo: 'girar' });
    await accion({ tipo: 'cambiarCancion' });
    expect(reproducciones()).toEqual([]); // no arranca la música antes de tiempo
    sonando = true; // el DJ la había puesto a mano
    await accion({ tipo: 'cambiarCancion' });
    expect(reproducciones()).toHaveLength(1);
    expect(reproducciones()[0]).toContain(esperada());
  });
  it('si Spotify falla, la acción vale igual y llega el aviso', async () => {
    await montar(true);
    app.cerrar();
    rmSync(raiz, { recursive: true, force: true });
    await srv.cerrar();
    raiz = mkdtempSync(join(tmpdir(), 'ruleta-spotify-auto-'));
    app = Aplicacion.abrir(raiz, { csvInicial: CSV, ejecutorSpotify: async () => { throw new Error('Not authorized to send Apple events (-1743)'); } });
    srv = await iniciarServidores({
      aplicacion: app, ips: () => ['127.0.0.1'], puertoControl: 0, puertoJugadores: 0, direccionJugadores: '127.0.0.1',
      limites: { entradas: [1000, 1000], mensajes: [1000, 1000] }, spotifyAutomatico: true,
    });
    await accion({ tipo: 'empezar' });
    await accion({ tipo: 'girar' });
    const r = await accion({ tipo: 'empezarPrueba' });
    expect(r.estado).toBe(200);
    expect(r.cuerpo).toMatchObject({ ok: true, avisoSpotify: expect.stringMatching(/Automatización/) });
    expect(app.juego.partida.estado.fase).toBe('PRUEBA');
  });
  it('sin la opción (como en las pruebas) nunca toca Spotify', async () => {
    await montar(false);
    await accion({ tipo: 'empezar' });
    await accion({ tipo: 'girar' });
    await accion({ tipo: 'empezarPrueba' });
    await accion({ tipo: 'cambiarCancion' });
    expect(scripts).toEqual([]);
  });
});
