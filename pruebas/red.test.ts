import { request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { cerrado, conectar, pedir, sockets } from './clienteRed';
import { CONFIG_POR_DEFECTO, type Cancion, type Config } from '../juego';
import { iniciarServidores, type OpcionesServidores, type Servidores } from '../servidor/app';
import { AjustesPantalla } from '../servidor/pantalla';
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

const idMovil = (n: number) => `movil-${String(n).padStart(4, '0')}`;
/** El DJ apunta a la persona (si no está) y su móvil elige ese nombre. */
const unirse = (n: number, equipoId: string, codigo = 'ABCD', nombre = `Invitado ${n}`) => {
  const buscar = () => juego.sala.listar().find((j) => j.nombre === nombre);
  if (!buscar()) juego.cambiarSala((s) => s.anadir(nombre, equipoId));
  return pedir(servidores.puertoJugadores, 'POST', '/api/unirse', { codigo, jugadorId: idMovil(n), persona: buscar()?.publico ?? 'nadie' });
};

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
    // La Pantalla sí existe en este puerto (para el iPad), pero sin la llave se rechaza: ver «Pantalla en el iPad».
    await expect(conectar(servidores.puertoJugadores, '/ws/pantalla')).rejects.toMatchObject({ estado: 403 });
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
    const m = await control.esperar((x) => x.tipo === 'estado' && x.datos.jugadores[0]?.conMovil);
    expect(m.datos.jugadores[0].nombre).toBe('Invitado 1');
  });
  it('un código incorrecto no entra, y tras 10 fallos se bloquea esa IP aunque acierte', async () => {
    await montar();
    expect((await unirse(1, 'e1', 'ZZZZ')).estado).toBe(403);
    for (let i = 0; i < 9; i++) await unirse(1, 'e1', 'ZZZZ');
    const bloqueado = await unirse(1, 'e1', 'ABCD');
    expect(bloqueado.estado).toBe(429);
    expect(juego.sala.listar().filter((j) => j.conMovil)).toHaveLength(0);
  });
  it('un código antiguo de otra partida no sirve', async () => {
    await montar();
    expect((await unirse(1, 'e1', 'ABCE')).estado).toBe(403);
  });
  it('GET /api/sala devuelve la lista para elegir quién eres, sin datos privados, y exige el código', async () => {
    await montar();
    await unirse(1, 'e1');
    const r = await pedir(servidores.puertoJugadores, 'GET', '/api/sala?codigo=ABCD');
    juego.sala.anadir('Libre');
    const r2 = await pedir(servidores.puertoJugadores, 'GET', '/api/sala?codigo=ABCD');
    expect(r.cuerpo.personas).toHaveLength(1);
    expect(r2.cuerpo.personas).toMatchObject([{ nombre: 'Invitado 1', ocupada: true }, { nombre: 'Libre', ocupada: false }]);
    expect(JSON.stringify(r2.cuerpo)).not.toContain(idMovil(1));
    expect((await pedir(servidores.puertoJugadores, 'GET', '/api/sala')).estado).toBe(403);
  });
  it('40 móviles entran a la vez sin duplicados ni errores', async () => {
    await montar(CONFIG_POR_DEFECTO);
    const resultados = await Promise.all(Array.from({ length: 40 }, (_, i) => unirse(i, '')));
    expect(resultados.every((r) => r.estado === 200)).toBe(true);
    expect(new Set(juego.sala.listar().map((j) => j.id)).size).toBe(40);
  });
  it('si 20 móviles eligen el mismo nombre a la vez, solo se lo queda uno', async () => {
    await montar();
    const resultados = await Promise.all(Array.from({ length: 20 }, (_, i) => unirse(i, 'e1', 'ABCD', 'Ana')));
    expect(resultados.filter((r) => r.estado === 200)).toHaveLength(1);
    expect(resultados.filter((r) => r.estado === 409)).toHaveLength(19);
    expect(juego.sala.listar()).toHaveLength(1);
  });
  it('un móvil no puede apuntarse con un nombre que no está en la lista', async () => {
    await montar();
    const r = await pedir(servidores.puertoJugadores, 'POST', '/api/unirse', { codigo: 'ABCD', jugadorId: idMovil(1), persona: 'inventada', nombre: 'Colado', equipoId: 'e1' });
    expect(r.estado).toBe(409);
    expect(juego.sala.listar()).toHaveLength(0);
  });
  it('«No soy yo» suelta el nombre, cierra ese móvil y deja elegir otro', async () => {
    await montar();
    await unirse(1, 'e1');
    const movil = await conectar(servidores.puertoJugadores, `/ws/jugador?id=${idMovil(1)}&codigo=ABCD`);
    await movil.esperar((m) => m.tipo === 'estado');
    expect((await pedir(servidores.puertoJugadores, 'POST', '/api/soltar', { codigo: 'ABCD', jugadorId: idMovil(1) })).estado).toBe(200);
    expect(await cerrado(movil)).toBe(4403);
    expect((await unirse(2, 'e1', 'ABCD', 'Invitado 1')).estado).toBe(200);
    expect((await pedir(servidores.puertoJugadores, 'POST', '/api/soltar', { codigo: 'ZZZZ', jugadorId: idMovil(2) })).estado).toBe(403);
  });
  it('quien no tiene equipo ve la partida pero no puede jugar', async () => {
    await montar();
    await unirse(1, '');
    await accion({ tipo: 'empezar' });
    const movil = await conectar(servidores.puertoJugadores, `/ws/jugador?id=${idMovil(1)}&codigo=ABCD`);
    const m = await movil.esperar((x) => x.tipo === 'estado');
    expect(m.datos).toMatchObject({ miEquipoId: '', esMiTurno: false, miNombre: 'Invitado 1' });
    movil.enviar({ tipo: 'intento', id: 'a1', intento: { tipo: 'girar' } });
    expect((await movil.esperar((x) => x.tipo === 'resultado')).error).toMatch(/equipo/);
  });
  it('rechaza cuerpos mal formados sin romperse', async () => {
    await montar();
    for (const cuerpo of [null, [], 'x', { codigo: 'ABCD' }, { codigo: 'ABCD', jugadorId: 5, nombre: 'a', equipoId: 'e1' }, { codigo: 'ABCD', jugadorId: idMovil(1), persona: {} }]) {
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
  it('gestiona la sala: añadir, cambiar de equipo, renombrar, repartir y cerrar entrada', async () => {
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
  it('tras un fallo los móviles ven la solución y «robar» se rechaza', async () => {
    await montar(configCon({}, 'decada'));
    for (const [i, e] of ['e1', 'e2'].entries()) await unirse(i + 1, e);
    const [, m2] = await Promise.all([1, 2].map((n) => conectar(servidores.puertoJugadores, `/ws/jugador?id=${idMovil(n)}&codigo=ABCD`)));
    await accion({ tipo: 'empezar' });
    await accion({ tipo: 'girar' });
    await accion({ tipo: 'empezarPrueba' });
    await accion({ tipo: 'responder', respuesta: { tipo: 'dj', acierto: false } });
    await m2!.esperar((m) => m.datos?.fase === 'SOLUCION');
    m2!.enviar({ tipo: 'intento', id: 'rob', intento: { tipo: 'robar' } });
    const r = await m2!.esperar((m) => m.id === 'rob' || m.tipo === 'error');
    expect(r.ok).not.toBe(true);
    expect(juego.partida.estado.fase).toBe('SOLUCION');
  });
});

describe('Pantalla en el iPad', () => {
  const LLAVE = 'f'.repeat(32);
  const montarConLlave = () => montar(CONFIG_POR_DEFECTO, { pantalla: new AjustesPantalla(LLAVE) });

  it('por la wifi solo se lee con la llave, y nunca con una parecida', async () => {
    await montarConLlave();
    const J = servidores.puertoJugadores;
    for (const ruta of ['/api/pantalla/red', '/api/pantalla/red?llave=', `/api/pantalla/red?llave=${'e'.repeat(32)}`, `/api/pantalla/red?llave=${LLAVE}0`, '/api/pantalla/qr.svg']) {
      expect((await pedir(J, 'GET', ruta)).estado, ruta).toBe(403);
    }
    await expect(conectar(J, `/ws/pantalla?llave=${'e'.repeat(32)}`)).rejects.toMatchObject({ estado: 403 });
    expect((await pedir(J, 'GET', `/api/pantalla/red?llave=${LLAVE}`)).estado).toBe(200);
    const pantalla = await conectar(J, `/ws/pantalla?llave=${LLAVE}`);
    const m = await pantalla.esperar((x) => x.tipo === 'estado');
    expect(m.datos).toMatchObject({ fase: 'INICIO', codigo: 'ABCD', formato: 'auto' });
    expect(JSON.stringify(m.datos)).not.toContain('SECRETO'); // la misma vista sin secretos que la tele
  });
  it('Control da el enlace con la llave; ese enlace y el formato solo existen en el Mac', async () => {
    await montarConLlave();
    const r = await pedir(servidores.puertoControl, 'GET', '/api/control/pantalla');
    expect(r.cuerpo).toMatchObject({ ok: true, formato: 'auto', url: `http://127.0.0.1:${servidores.puertoJugadores}/pantalla?llave=${LLAVE}` });
    for (const ruta of ['/api/control/pantalla', '/api/control/pantalla/qr.svg']) {
      expect((await pedir(servidores.puertoJugadores, 'GET', ruta)).estado, ruta).toBe(404);
    }
    expect((await pedir(servidores.puertoJugadores, 'POST', '/api/control/pantalla/formato', { formato: 'ipad' })).estado).toBe(404);
  });
  it('el DJ cambia el formato y llega al momento a la tele y al iPad', async () => {
    await montarConLlave();
    const tele = await conectar(servidores.puertoControl, '/ws/pantalla');
    const ipad = await conectar(servidores.puertoJugadores, `/ws/pantalla?llave=${LLAVE}`);
    await Promise.all([tele.esperar((x) => x.tipo === 'estado'), ipad.esperar((x) => x.tipo === 'estado')]);
    expect((await pedir(servidores.puertoControl, 'POST', '/api/control/pantalla/formato', { formato: 'ipad' })).estado).toBe(200);
    await tele.esperar((x) => x.datos?.formato === 'ipad');
    await ipad.esperar((x) => x.datos?.formato === 'ipad');
    // Y sigue recibiendo la partida: tras una acción del DJ el iPad ve la fase nueva con el formato elegido.
    await accion({ tipo: 'empezar' });
    await ipad.esperar((x) => x.datos?.fase === 'TURNO' && x.datos?.formato === 'ipad');
  });
  it('rechaza formatos que no existen', async () => {
    await montarConLlave();
    for (const formato of ['movil', '', 3, null]) {
      expect((await pedir(servidores.puertoControl, 'POST', '/api/control/pantalla/formato', { formato })).estado, String(formato)).toBe(400);
    }
    expect((await pedir(servidores.puertoControl, 'GET', '/api/control/pantalla')).cuerpo).toMatchObject({ formato: 'auto' });
  });
  it('cada arranque tiene una llave distinta y larga', () => {
    const a = new AjustesPantalla();
    const b = new AjustesPantalla();
    expect(a.llave).toMatch(/^[0-9a-f]{32}$/);
    expect(a.llave).not.toBe(b.llave);
    expect(a.llaveValida(b.llave)).toBe(false);
    expect(a.llaveValida(a.llave)).toBe(true);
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
