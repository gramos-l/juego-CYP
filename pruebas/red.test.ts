import { request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { CONFIG_POR_DEFECTO, type Cancion, type Config } from '../juego';
import { iniciarServidores, type OpcionesServidores, type Servidores } from '../servidor/app';
import { abrirBd } from '../servidor/bd';
import { Juego } from '../servidor/juego';
import { direccionesLocales } from '../servidor/seguridad';
import { Sesion } from '../servidor/sesion';
import { configCon, equipos } from './ayudas';

// ---------- Montaje ----------

const cancionesMarcadas = (): Cancion[] =>
  Array.from({ length: 60 }, (_, i) => ({
    id: `id-${i}`,
    titulo: `TITULO_SECRETO_${i}_FIN`,
    artista: `ARTISTA_SECRETO_${i}_FIN`,
    anio: 1980 + i,
  }));

let carpeta: string;
let db: DatabaseSync;
let juego: Juego;
let servidores: Servidores;
const sockets: WebSocket[] = [];

async function montar(config: Config = CONFIG_POR_DEFECTO, extra: Partial<OpcionesServidores> = {}) {
  db = abrirBd(join(carpeta, 'ruleta.sqlite'));
  let n = 0;
  const r = Sesion.nueva(db, equipos(3), cancionesMarcadas(), config, { semilla: () => ++n, codigo: () => 'ABCD' });
  if (!r.ok) throw new Error(r.error);
  juego = new Juego({ db, sesion: r.sesion });
  servidores = await iniciarServidores({
    obtenerJuego: () => juego,
    ips: () => ['127.0.0.1'],
    puertoControl: 0,
    puertoJugadores: 0,
    direccionJugadores: '127.0.0.1',
    limites: { entradas: [1000, 1000], mensajes: [1000, 1000] },
    ...extra,
  });
}

beforeEach(() => {
  carpeta = mkdtempSync(join(tmpdir(), 'ruleta-red-'));
});
afterEach(async () => {
  for (const s of sockets.splice(0)) s.terminate();
  await servidores?.cerrar();
  if (db?.isOpen) db.close();
  rmSync(carpeta, { recursive: true, force: true });
});

// ---------- Clientes ----------

interface RespuestaHttp {
  estado: number;
  cuerpo: any;
}

function pedir(
  puerto: number,
  metodo: 'GET' | 'POST',
  ruta: string,
  cuerpo?: unknown,
  cabeceras: Record<string, string> = {},
): Promise<RespuestaHttp> {
  return new Promise((resolver, rechazar) => {
    const datos = cuerpo === undefined ? undefined : JSON.stringify(cuerpo);
    const req = request(
      {
        host: '127.0.0.1',
        port: puerto,
        method: metodo,
        path: ruta,
        headers: { ...(datos ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(datos) } : {}), ...cabeceras },
      },
      (res) => {
        let texto = '';
        res.on('data', (c) => (texto += c));
        res.on('end', () => {
          let json: unknown = texto;
          try {
            json = JSON.parse(texto);
          } catch {
            /* no era JSON */
          }
          resolver({ estado: res.statusCode ?? 0, cuerpo: json });
        });
      },
    );
    req.on('error', rechazar);
    if (datos) req.write(datos);
    req.end();
  });
}

interface Cliente {
  socket: WebSocket;
  /** Todo lo recibido, tal cual llegó por la red. */
  crudos: string[];
  mensajes: any[];
  esperar: (predicado: (m: any) => boolean, ms?: number) => Promise<any>;
  enviar: (m: unknown) => void;
}

function conectar(puerto: number, ruta: string, origen?: string, host?: string): Promise<Cliente> {
  return new Promise((resolver, rechazar) => {
    const cabeceras: Record<string, string> = {};
    if (origen) cabeceras.Origin = origen;
    if (host) cabeceras.Host = host;
    const socket = new WebSocket(`ws://127.0.0.1:${puerto}${ruta}`, { headers: cabeceras });
    sockets.push(socket);
    const cliente: Cliente = {
      socket,
      crudos: [],
      mensajes: [],
      esperar: (predicado, ms = 2000) =>
        new Promise((ok, fallo) => {
          const previo = cliente.mensajes.find(predicado);
          if (previo) return ok(previo);
          const temporizador = setTimeout(() => fallo(new Error('Tiempo agotado esperando un mensaje')), ms);
          socket.on('message', () => {
            const m = cliente.mensajes.find(predicado);
            if (m) {
              clearTimeout(temporizador);
              ok(m);
            }
          });
        }),
      enviar: (m) => socket.send(JSON.stringify(m)),
    };
    socket.on('message', (d) => {
      const texto = d.toString();
      cliente.crudos.push(texto);
      cliente.mensajes.push(JSON.parse(texto));
    });
    socket.once('open', () => resolver(cliente));
    socket.once('unexpected-response', (_req, res) => rechazar(Object.assign(new Error(`HTTP ${res.statusCode}`), { estado: res.statusCode })));
    socket.once('error', rechazar);
  });
}

const cerrado = (c: Cliente): Promise<number> =>
  new Promise((ok) => (c.socket.readyState === WebSocket.CLOSED ? ok(0) : c.socket.once('close', (codigo) => ok(codigo))));

const idMovil = (n: number) => `movil-${String(n).padStart(4, '0')}`;
const unirse = (n: number, equipoId: string, codigo = 'ABCD', nombre = `Invitado ${n}`) =>
  pedir(servidores.puertoJugadores, 'POST', '/api/unirse', { codigo, jugadorId: idMovil(n), nombre, equipoId });

let contador = 0;
const accion = (cuerpo: unknown) => pedir(servidores.puertoControl, 'POST', '/api/control/accion', { id: `t${++contador}`, accion: cuerpo });

// ---------- Pruebas ----------

describe('aislamiento de puertos', () => {
  it('Control no existe en el puerto de los móviles', async () => {
    await montar();
    for (const ruta of ['/api/control/estado', '/api/control/accion', '/api/control/sala/quitar', '/api/control/salir']) {
      const r = await pedir(servidores.puertoJugadores, 'GET', ruta);
      expect(r.estado, ruta).toBe(404);
    }
    await expect(conectar(servidores.puertoJugadores, '/ws/control')).rejects.toMatchObject({ estado: 404 });
    await expect(conectar(servidores.puertoJugadores, '/ws/pantalla')).rejects.toMatchObject({ estado: 404 });
  });
  it('el puerto de Control no escucha en la red local, solo en 127.0.0.1', async () => {
    await montar();
    const ip = direccionesLocales()[0];
    if (!ip) return; // sin red no hay nada que comprobar
    const alcanzable = await new Promise<boolean>((ok) => {
      const req = request({ host: ip, port: servidores.puertoControl, path: '/api/control/estado', timeout: 1500 }, () => ok(true));
      req.on('error', () => ok(false));
      req.on('timeout', () => {
            req.destroy();
            ok(false);
      });
      req.end();
    });
    expect(alcanzable).toBe(false);
  });
  it('los móviles no tienen rutas de jugador en el puerto de Control', async () => {
    await montar();
    expect((await pedir(servidores.puertoControl, 'POST', '/api/unirse', {})).estado).toBe(404);
  });
});

describe('Host y Origin', () => {
  it('rechaza un Host ajeno en ambos puertos', async () => {
    await montar();
    for (const puerto of [servidores.puertoJugadores, servidores.puertoControl]) {
      const r = await pedir(puerto, 'GET', '/api/sala?codigo=ABCD', undefined, { Host: 'evil.com' });
      expect(r.estado).toBe(403);
    }
    const r = await pedir(servidores.puertoControl, 'GET', '/api/control/estado', undefined, { Host: `192.168.1.5:${servidores.puertoControl}` });
    expect(r.estado).toBe(403);
  });
  it('rechaza un Origin ajeno en peticiones y en WebSocket', async () => {
    await montar();
    const r = await pedir(servidores.puertoControl, 'POST', '/api/control/accion', { id: 'x', accion: { tipo: 'empezar' } }, { Origin: 'http://evil.com' });
    expect(r.estado).toBe(403);
    expect(juego.partida.estado.fase).toBe('INICIO');
    await expect(conectar(servidores.puertoControl, '/ws/control', 'http://evil.com')).rejects.toMatchObject({ estado: 403 });
    await expect(conectar(servidores.puertoControl, '/ws/pantalla', 'http://evil.com')).rejects.toMatchObject({ estado: 403 });
  });
  it('acepta el Origin propio', async () => {
    await montar();
    const c = await conectar(servidores.puertoControl, '/ws/pantalla', `http://127.0.0.1:${servidores.puertoControl}`);
    expect((await c.esperar((m) => m.tipo === 'estado')).datos.fase).toBe('INICIO');
  });
});

describe('entrada de jugadores', () => {
  it('con el código correcto el móvil entra y aparece en Control al instante', async () => {
    await montar();
    const control = await conectar(servidores.puertoControl, '/ws/control');
    await control.esperar((m) => m.tipo === 'estado');
    const r = await unirse(1, 'e2');
    expect(r.estado).toBe(200);
    expect(r.cuerpo).toMatchObject({ ok: true, nuevo: true, jugador: { nombre: 'Invitado 1', equipoId: 'e2' } });
    const m = await control.esperar((x) => x.tipo === 'estado' && x.datos.jugadores.length === 1);
    expect(m.datos.jugadores[0].nombre).toBe('Invitado 1');
  });
  it('un código incorrecto no entra, y tras 10 fallos se bloquea esa IP aunque acierte', async () => {
    await montar();
    expect((await unirse(1, 'e1', 'ZZZZ')).estado).toBe(403);
    for (let i = 0; i < 9; i++) await unirse(1, 'e1', 'ZZZZ');
    const bloqueado = await unirse(1, 'e1', 'ABCD');
    expect(bloqueado.estado).toBe(429);
    expect(juego.sala.listar()).toHaveLength(0);
  });
  it('un código antiguo de otra partida no sirve', async () => {
    await montar();
    expect((await unirse(1, 'e1', 'ABCE')).estado).toBe(403);
  });
  it('GET /api/sala devuelve los equipos con su ocupación y exige el código', async () => {
    await montar();
    await unirse(1, 'e1');
    const r = await pedir(servidores.puertoJugadores, 'GET', '/api/sala?codigo=ABCD');
    expect(r.cuerpo.equipos).toEqual([
      { id: 'e1', nombre: 'Equipo 1', personas: 1 },
      { id: 'e2', nombre: 'Equipo 2', personas: 0 },
      { id: 'e3', nombre: 'Equipo 3', personas: 0 },
    ]);
    expect((await pedir(servidores.puertoJugadores, 'GET', '/api/sala')).estado).toBe(403);
  });
  it('40 móviles entran a la vez sin duplicados ni errores, con nombres repetidos', async () => {
    await montar(CONFIG_POR_DEFECTO);
    const resultados = await Promise.all(
      Array.from({ length: 40 }, (_, i) => unirse(i, `e${(i % 3) + 1}`, 'ABCD', 'Ana')),
    );
    const fallos = resultados.filter((r) => r.estado !== 200);
    // 3 equipos x 10 = 30 plazas: los 10 últimos reciben "equipo completo" y no rompen nada.
    expect(fallos.every((r) => r.estado === 409)).toBe(true);
    expect(juego.sala.listar()).toHaveLength(30);
    expect(new Set(juego.sala.listar().map((j) => j.id)).size).toBe(30);
  });
  it('rechaza cuerpos mal formados sin romperse', async () => {
    await montar();
    for (const cuerpo of [null, [], 'x', { codigo: 'ABCD' }, { codigo: 'ABCD', jugadorId: 5, nombre: 'a', equipoId: 'e1' }, { codigo: 'ABCD', jugadorId: idMovil(1), nombre: {}, equipoId: 'e1' }]) {
      const r = await pedir(servidores.puertoJugadores, 'POST', '/api/unirse', cuerpo);
      expect([400, 403], JSON.stringify(cuerpo)).toContain(r.estado);
    }
    const sinJson = await pedir(servidores.puertoJugadores, 'POST', '/api/unirse', undefined, { 'content-type': 'application/json' });
    expect(sinJson.estado).toBe(400);
    expect((await unirse(1, 'e1')).estado).toBe(200); // sigue funcionando
  });
  it('un cuerpo enorme se rechaza', async () => {
    await montar();
    const r = await pedir(servidores.puertoJugadores, 'POST', '/api/unirse', { codigo: 'ABCD', jugadorId: idMovil(1), nombre: 'x'.repeat(100_000), equipoId: 'e1' });
    expect(r.estado).toBe(413);
  });
  it('los errores no devuelven texto interno', async () => {
    await montar();
    const r = await pedir(servidores.puertoJugadores, 'POST', '/api/unirse', undefined, { 'content-type': 'application/json' });
    expect(JSON.stringify(r.cuerpo)).not.toMatch(/at |node_modules|\.ts/);
  });
});

describe('WebSocket del móvil', () => {
  it('no deja conectar con código ni id incorrectos', async () => {
    await montar();
    await unirse(1, 'e1');
    for (const ruta of [`/ws/jugador?id=${idMovil(1)}&codigo=ZZZZ`, `/ws/jugador?id=${idMovil(2)}&codigo=ABCD`, '/ws/jugador']) {
      const c = await conectar(servidores.puertoJugadores, ruta);
      expect(await cerrado(c), ruta).toBe(4403);
      expect(c.mensajes).toHaveLength(0);
    }
  });
  it('recibe su vista al conectar y vuelve a su equipo tras reconectar sin duplicarse', async () => {
    await montar();
    await unirse(1, 'e3');
    const a = await conectar(servidores.puertoJugadores, `/ws/jugador?id=${idMovil(1)}&codigo=ABCD`);
    expect((await a.esperar((m) => m.tipo === 'estado')).datos.miEquipoId).toBe('e3');
    a.socket.terminate(); // se bloquea el móvil o se pierde la wifi
    await unirse(1, 'e1'); // al volver intenta entrar otra vez, con otro equipo
    const b = await conectar(servidores.puertoJugadores, `/ws/jugador?id=${idMovil(1)}&codigo=ABCD`);
    expect((await b.esperar((m) => m.tipo === 'estado')).datos.miEquipoId).toBe('e3');
    expect(juego.sala.listar()).toHaveLength(1);
  });
  it('un móvil no puede enviar acciones de Control', async () => {
    await montar();
    await unirse(1, 'e1');
    const c = await conectar(servidores.puertoJugadores, `/ws/jugador?id=${idMovil(1)}&codigo=ABCD`);
    await c.esperar((m) => m.tipo === 'estado');
    for (const [i, intento] of [{ tipo: 'empezar' }, { tipo: 'siguiente' }, { tipo: 'ajustarPuntos', equipoId: 'e1', delta: 50 }, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } }].entries()) {
      c.enviar({ tipo: 'intento', id: `x${i}`, intento });
      const r = await c.esperar((m) => m.tipo === 'resultado' && m.id === `x${i}`);
      expect(r.ok).toBe(false);
    }
    expect(juego.partida.estado.fase).toBe('INICIO');
    expect(juego.partida.estado.historial).toEqual([]);
  });
  it('mensajes que no son JSON o no son objetos no tumban la conexión', async () => {
    await montar();
    await unirse(1, 'e1');
    const c = await conectar(servidores.puertoJugadores, `/ws/jugador?id=${idMovil(1)}&codigo=ABCD`);
    c.socket.send('esto no es json');
    c.socket.send('42');
    c.socket.send('null');
    c.enviar({ tipo: 'ping' });
    await c.esperar((m) => m.tipo === 'pong');
    expect(c.socket.readyState).toBe(WebSocket.OPEN);
  });
  it('un mensaje demasiado grande cierra la conexión', async () => {
    await montar();
    await unirse(1, 'e1');
    const c = await conectar(servidores.puertoJugadores, `/ws/jugador?id=${idMovil(1)}&codigo=ABCD`);
    c.socket.send('x'.repeat(10_000));
    expect(await cerrado(c)).toBe(1009);
  });
  it('si el DJ quita a alguien, su conexión se cierra', async () => {
    await montar();
    await unirse(1, 'e1');
    const c = await conectar(servidores.puertoJugadores, `/ws/jugador?id=${idMovil(1)}&codigo=ABCD`);
    await c.esperar((m) => m.tipo === 'estado');
    await pedir(servidores.puertoControl, 'POST', '/api/control/sala/quitar', { jugadorId: idMovil(1) });
    expect(await cerrado(c)).toBe(4403);
  });
  it('limita la frecuencia de mensajes por IP sin cortar la conexión', async () => {
    await montar(CONFIG_POR_DEFECTO, { limites: { mensajes: [3, 0.001], entradas: [1000, 1000] } });
    await unirse(1, 'e1');
    const c = await conectar(servidores.puertoJugadores, `/ws/jugador?id=${idMovil(1)}&codigo=ABCD`);
    for (let i = 0; i < 10; i++) c.enviar({ tipo: 'ping' });
    await c.esperar((m) => m.tipo === 'error');
    expect(c.socket.readyState).toBe(WebSocket.OPEN);
  });
});

describe('Control', () => {
  it('acepta acciones y rechaza las mal formadas', async () => {
    await montar();
    expect((await accion({ tipo: 'empezar' })).estado).toBe(200);
    expect(juego.partida.estado.fase).toBe('TURNO');
    for (const mala of [null, {}, { tipo: 'nueva' }, { tipo: 'robar' }, 'girar']) {
      expect((await accion(mala)).estado, JSON.stringify(mala)).toBe(400);
    }
    expect((await pedir(servidores.puertoControl, 'POST', '/api/control/accion', { accion: { tipo: 'girar' } })).estado).toBe(400); // sin id
    expect((await accion({ tipo: 'siguiente' })).estado).toBe(400); // válida pero fuera de fase
  });
  it('los cambios llegan a Pantalla y a Control a la vez', async () => {
    await montar();
    const pantalla = await conectar(servidores.puertoControl, '/ws/pantalla');
    const control = await conectar(servidores.puertoControl, '/ws/control');
    await accion({ tipo: 'empezar' });
    expect((await pantalla.esperar((m) => m.datos.fase === 'TURNO')).datos.equipos).toHaveLength(3);
    await control.esperar((m) => m.datos.fase === 'TURNO');
  });
  it('gestiona la sala: añadir sin móvil, cambiar de equipo, renombrar, repartir y cerrar entrada', async () => {
    await montar();
    const p = servidores.puertoControl;
    const alta = await pedir(p, 'POST', '/api/control/sala/anadir', { nombre: 'Abuela', equipoId: 'e1' });
    expect(alta.cuerpo.ok).toBe(true);
    const id = alta.cuerpo.jugador.id;
    expect((await pedir(p, 'POST', '/api/control/sala/cambiar', { jugadorId: id, equipoId: 'e2' })).estado).toBe(200);
    expect((await pedir(p, 'POST', '/api/control/sala/renombrar', { jugadorId: id, nombre: 'Abuela Pepa' })).estado).toBe(200);
    expect(juego.sala.obtener(id)).toMatchObject({ nombre: 'Abuela Pepa', equipoId: 'e2', conMovil: false });
    expect((await pedir(p, 'POST', '/api/control/sala/repartir', {})).estado).toBe(200);
    expect((await pedir(p, 'POST', '/api/control/sala/entrada', { abierta: false })).estado).toBe(200);
    expect((await unirse(7, 'e1')).estado).toBe(409);
    expect((await pedir(p, 'POST', '/api/control/sala/quitar', { jugadorId: id })).estado).toBe(200);
    expect((await pedir(p, 'POST', '/api/control/sala/quitar', { jugadorId: id })).estado).toBe(400);
    expect((await pedir(p, 'POST', '/api/control/sala/entrada', { abierta: 'si' })).estado).toBe(400);
  });
  it('Salir responde antes de cerrar y avisa a quien arranca', async () => {
    let salidas = 0;
    await montar(CONFIG_POR_DEFECTO, { alSalir: () => salidas++ });
    const r = await pedir(servidores.puertoControl, 'POST', '/api/control/salir', {});
    expect(r.cuerpo.ok).toBe(true);
    await new Promise((ok) => setTimeout(ok, 50));
    expect(salidas).toBe(1);
  });
});

describe('partida completa por la red', () => {
  it('un turno con Control, Pantalla y 3 móviles, sin filtrar la solución antes de tiempo', async () => {
    await montar(configCon({}, 'decada'));
    const pantalla = await conectar(servidores.puertoControl, '/ws/pantalla');
    for (const [i, e] of ['e1', 'e2', 'e3'].entries()) expect((await unirse(i + 1, e)).estado).toBe(200);
    const moviles = await Promise.all(
      [1, 2, 3].map((n) => conectar(servidores.puertoJugadores, `/ws/jugador?id=${idMovil(n)}&codigo=ABCD`)),
    );
    await accion({ tipo: 'empezar' });

    // Gira un móvil que NO es del equipo en turno: no vale. Luego gira el bueno.
    moviles[1]!.enviar({ tipo: 'intento', id: 'g-malo', intento: { tipo: 'girar' } });
    expect((await moviles[1]!.esperar((m) => m.id === 'g-malo')).ok).toBe(false);
    moviles[0]!.enviar({ tipo: 'intento', id: 'g1', intento: { tipo: 'girar' } });
    expect((await moviles[0]!.esperar((m) => m.id === 'g1')).ok).toBe(true);
    await accion({ tipo: 'empezarPrueba' });
    await Promise.all(moviles.map((m) => m.esperar((x) => x.tipo === 'estado' && x.datos.fase === 'PRUEBA')));

    const oculta = juego.partida.estado.cancionActual!;
    const decada = Math.floor(oculta.anio / 10) * 10;
    moviles[0]!.enviar({ tipo: 'intento', id: 'r1', intento: { tipo: 'responder', respuesta: { tipo: 'decada', decada } } });
    expect((await moviles[0]!.esperar((m) => m.id === 'r1')).ok).toBe(true);
    await pantalla.esperar((m) => m.datos.fase === 'SOLUCION');

    // Antes de la solución, ningún byte enviado a Pantalla ni a móviles contiene la canción.
    const todos = [pantalla, ...moviles];
    for (const c of todos) {
      const hastaSolucion = c.crudos.filter((t) => JSON.parse(t).datos?.fase !== 'SOLUCION' && JSON.parse(t).datos?.fase !== 'FINAL');
      expect(hastaSolucion.length).toBeGreaterThan(0);
      for (const t of hastaSolucion) {
        expect(t).not.toContain(oculta.titulo);
        expect(t).not.toContain(oculta.artista);
        expect(t).not.toContain(`"${oculta.id}"`);
      }
    }
    // En la solución sí llega a todos.
    for (const c of todos) {
      const sol = await c.esperar((m) => m.datos?.fase === 'SOLUCION');
      expect(sol.datos.solucion.titulo).toBe(oculta.titulo);
    }
    expect(juego.partida.estado.historial).toEqual([{ turno: 0, equipoId: 'e1', puntos: 1, motivo: 'acierto' }]);
  });
  it('dos móviles roban a la vez: se lo lleva uno solo', async () => {
    await montar(configCon({}, 'decada'));
    for (const [i, e] of ['e1', 'e2', 'e3'].entries()) await unirse(i + 1, e);
    const [m1, m2, m3] = await Promise.all(
      [1, 2, 3].map((n) => conectar(servidores.puertoJugadores, `/ws/jugador?id=${idMovil(n)}&codigo=ABCD`)),
    );
    await accion({ tipo: 'empezar' });
    await accion({ tipo: 'girar' });
    await accion({ tipo: 'empezarPrueba' });
    await accion({ tipo: 'responder', respuesta: { tipo: 'dj', acierto: false } });
    await m2!.esperar((m) => m.datos?.fase === 'ROBO');
    m2!.enviar({ tipo: 'intento', id: 'rob', intento: { tipo: 'robar' } });
    m3!.enviar({ tipo: 'intento', id: 'rob', intento: { tipo: 'robar' } });
    const [a, b] = await Promise.all([m2!.esperar((m) => m.id === 'rob'), m3!.esperar((m) => m.id === 'rob')]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(['e2', 'e3']).toContain(juego.partida.estado.ladronId);
    expect(m1).toBeDefined();
  });
});

describe('cierre', () => {
  it('al cerrar, el puerto de los móviles deja de responder y sus conexiones se cortan', async () => {
    await montar();
    await unirse(1, 'e1');
    const c = await conectar(servidores.puertoJugadores, `/ws/jugador?id=${idMovil(1)}&codigo=ABCD`);
    await c.esperar((m) => m.tipo === 'estado');
    const puerto = servidores.puertoJugadores;
    await servidores.cerrar();
    await cerrado(c);
    await expect(pedir(puerto, 'GET', '/api/sala?codigo=ABCD')).rejects.toThrow();
  });
  it('si cambia la partida, los móviles con el código antiguo se desconectan', async () => {
    await montar();
    await unirse(1, 'e1');
    const c = await conectar(servidores.puertoJugadores, `/ws/jugador?id=${idMovil(1)}&codigo=ABCD`);
    await c.esperar((m) => m.tipo === 'estado');
    const r = Sesion.nueva(db, equipos(3), cancionesMarcadas(), CONFIG_POR_DEFECTO, { codigo: () => 'WXYZ' });
    if (!r.ok) throw new Error(r.error);
    juego = new Juego({ db, sesion: r.sesion });
    servidores.juegoCambiado();
    expect(await cerrado(c)).toBe(4410);
    expect((await unirse(1, 'e1', 'ABCD')).estado).toBe(403);
    expect((await unirse(1, 'e1', 'WXYZ')).estado).toBe(200);
  });
});
