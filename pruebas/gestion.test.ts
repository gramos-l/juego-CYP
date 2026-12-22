import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { iniciarServidores, type Servidores } from '../servidor/app';
import { Aplicacion } from '../servidor/aplicacion';
import { cerrado, conectar, pedir, sockets } from './clienteRed';

const CSV = readFileSync(new URL('../canciones.csv', import.meta.url), 'utf8');
let raiz: string;
let app: Aplicacion;
let srv: Servidores;

beforeEach(async () => {
  raiz = mkdtempSync(join(tmpdir(), 'ruleta-gestion-'));
  app = Aplicacion.abrir(raiz, { csvInicial: CSV });
  srv = await iniciarServidores({
    aplicacion: app,
    ips: () => ['127.0.0.1'],
    puertoControl: 0,
    puertoJugadores: 0,
    direccionJugadores: '127.0.0.1',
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
const codigoActual = () => app.juego.sesion.codigo;

describe('aislamiento de la gestión', () => {
  it('ninguna ruta de gestión existe en el puerto de los móviles', async () => {
    for (const [metodo, ruta] of [
      ['GET', '/api/control/canciones'], ['POST', '/api/control/canciones/importar'], ['POST', '/api/control/partida/nueva'],
      ['POST', '/api/control/copias/restaurar'], ['POST', '/api/control/borrar-todo'], ['GET', '/api/control/canciones/exportar?formato=csv'],
      ['GET', '/api/control/boda'], ['POST', '/api/control/boda/apuntar'], ['GET', '/api/control/boda/exportar?formato=texto'],
    ] as const) {
      expect((await pedir(srv.puertoJugadores, metodo, ruta, metodo === 'POST' ? {} : undefined)).estado, ruta).toBe(404);
    }
  });
});

describe('canciones', () => {
  it('lista y busca sin tildes', async () => {
    const todas = await C('GET', '/api/control/canciones');
    expect(todas.cuerpo.total).toBe(206);
    const r = await C('GET', '/api/control/canciones?buscar=DEJAME');
    expect(r.cuerpo.canciones.map((c: { titulo: string }) => c.titulo)).toContain('Déjame');
  });
  it('alta, edición, activar y borrado', async () => {
    const alta = await C('POST', '/api/control/canciones/anadir', { titulo: 'Nueva', artista: 'Alguien', anio: 2024 });
    expect(alta.estado).toBe(200);
    const id = alta.cuerpo.cancion.id;
    expect((await C('POST', '/api/control/canciones/anadir', { titulo: 'nueva', artista: 'ALGUIEN', anio: 2024 })).estado).toBe(400);
    expect((await C('POST', '/api/control/canciones/editar', { id, titulo: 'Nueva 2', artista: 'Alguien', anio: 2025 })).estado).toBe(200);
    expect((await C('POST', '/api/control/canciones/activar', { id, activa: false })).estado).toBe(200);
    expect(app.catalogo.obtener(id)).toMatchObject({ titulo: 'Nueva 2', anio: 2025, activa: false });
    expect((await C('POST', '/api/control/canciones/borrar', { id })).estado).toBe(200);
    expect((await C('POST', '/api/control/canciones/borrar', { id })).estado).toBe(400);
  });
  it('rechaza ids y datos que no son lo que se espera', async () => {
    for (const cuerpo of [{ id: '1' }, { id: -1 }, { id: 1.5 }, { id: null }, {}, [], 'x']) {
      expect((await C('POST', '/api/control/canciones/borrar', cuerpo)).estado, JSON.stringify(cuerpo)).toBe(400);
    }
    expect((await C('POST', '/api/control/canciones/activar', { id: 1, activa: 'si' })).estado).toBe(400);
    expect((await C('POST', '/api/control/canciones/anadir', 'texto')).estado).toBe(400);
  });
  it('importa con vista previa, descarta duplicados y cuenta los errores por línea', async () => {
    const texto = ['Hung Up; Madonna; 2005', 'Nueva uno; Alguien; 2010', 'Nueva dos; Alguien; 2011; javascript:alert(1)', 'Mala; X; mil'].join('\n');
    const vista = await C('POST', '/api/control/canciones/previsualizar', { texto });
    expect(vista.cuerpo.nuevas.map((n: { titulo: string }) => n.titulo)).toEqual(['Nueva uno']);
    expect(vista.cuerpo.duplicadas).toHaveLength(1);
    expect(vista.cuerpo.errores.map((e: { linea: number }) => e.linea)).toEqual([3, 4]);
    expect(app.catalogo.contar()).toBe(206);
    const hecho = await C('POST', '/api/control/canciones/importar', { texto });
    expect(hecho.cuerpo).toMatchObject({ ok: true, anadidas: 1, duplicadas: 1 });
    expect(app.catalogo.contar()).toBe(207);
  });
  it('acepta pegar la lista entera (más de 8 KB) en la importación', async () => {
    const r = await C('POST', '/api/control/canciones/previsualizar', { texto: CSV + CSV });
    expect(r.estado).toBe(200);
    expect(r.cuerpo.duplicadas.length).toBeGreaterThanOrEqual(206);
  });
  it('exporta CSV y texto con las cabeceras de descarga correctas', async () => {
    const csv = await pedir(srv.puertoControl, 'GET', '/api/control/canciones/exportar?formato=csv');
    expect(csv.estado).toBe(200);
    expect(String(csv.cuerpo).split('\n')[0]).toBe('título; artista; año; enlace');
    expect(String(csv.cuerpo).trim().split('\n')).toHaveLength(207);
    expect((await C('GET', '/api/control/canciones/exportar?formato=html')).estado).toBe(400);
    expect((await C('GET', '/api/control/canciones/exportar')).estado).toBe(400);
  });
  it('la lista de la boda se apunta, se exporta y se borra desde Control', async () => {
    const r = await C('POST', '/api/control/boda/apuntar', { titulo: 'Perfect', artista: 'Ed Sheeran' });
    expect(r.cuerpo.ok).toBe(true);
    expect((await C('POST', '/api/control/boda/apuntar', { titulo: 'perfect', artista: 'ed sheeran' })).cuerpo.ok).toBe(false);
    expect((await C('POST', '/api/control/boda/apuntar', 'texto')).estado).toBe(400);
    const txt = await C('GET', '/api/control/boda/exportar?formato=texto');
    expect(String(txt.cuerpo)).toBe('Perfect - Ed Sheeran\n');
    expect((await C('GET', '/api/control/boda/exportar?formato=pdf')).estado).toBe(400);
    expect((await C('POST', '/api/control/boda/borrar', { id: r.cuerpo.cancion.id })).cuerpo.ok).toBe(true);
    expect((await C('POST', '/api/control/boda/borrar', { id: r.cuerpo.cancion.id })).estado).toBe(404);
  });
  it('la URL de Spotify la construye el servidor', async () => {
    const [con] = app.catalogo.listar('Another One Bites');
    const r = await C('GET', `/api/control/canciones/spotify?id=${con!.id}`);
    expect(r.cuerpo.url).toBe('https://open.spotify.com/track/1KPuohcXPmJYQfdyg9zKmR');
    expect((await C('GET', '/api/control/canciones/spotify?id=99999')).estado).toBe(404);
    expect((await C('GET', '/api/control/canciones/spotify?id=abc')).estado).toBe(404);
  });
});

describe('partida nueva', () => {
  it('crea la partida, cambia el código y desconecta a los móviles con el código viejo', async () => {
    const viejo = codigoActual();
    const alta = await C('POST', '/api/control/sala/anadir', { nombre: 'Ana', equipoId: 'e1' });
    await C('POST', '/api/control/sala/anadir-varios', { texto: 'Luis' });
    await pedir(srv.puertoJugadores, 'POST', '/api/unirse', { codigo: viejo, jugadorId: 'movil-0001', persona: alta.cuerpo.jugador.publico });
    const movil = await conectar(srv.puertoJugadores, `/ws/jugador?id=movil-0001&codigo=${viejo}`);
    await movil.esperar((m) => m.tipo === 'estado');

    const r = await C('POST', '/api/control/partida/nueva', { equipos: ['Rojos', 'Azules'], config: { rondas: 2, robo: false } });
    expect(r.estado).toBe(200);
    expect(await cerrado(movil)).toBe(4410);
    expect(codigoActual()).not.toBe(viejo);
    // La lista de jugadores se conserva; los móviles tienen que volver a elegir.
    expect(app.juego.sala.listar()).toMatchObject([{ nombre: 'Ana', equipoId: 'e1', conMovil: false }, { nombre: 'Luis', equipoId: '', conMovil: false }]);
    expect(app.juego.partida.estado.equipos.map((e) => e.nombre)).toEqual(['Rojos', 'Azules']);
    expect(app.juego.partida.estado.config).toMatchObject({ rondas: 2, robo: false });
    expect((await pedir(srv.puertoJugadores, 'GET', `/api/sala?codigo=${viejo}`)).estado).toBe(403);
    expect((await pedir(srv.puertoJugadores, 'GET', `/api/sala?codigo=${codigoActual()}`)).estado).toBe(200);
  });
  it('Control recibe la partida nueva por WebSocket sin recargar', async () => {
    const control = await conectar(srv.puertoControl, '/ws/control');
    await control.esperar((m) => m.tipo === 'estado');
    await C('POST', '/api/control/partida/nueva', { equipos: ['Uno', 'Dos', 'Tres'] });
    const m = await control.esperar((x) => x.datos?.equipos?.length === 3);
    expect(m.datos.equipos.map((e: { nombre: string }) => e.nombre)).toEqual(['Uno', 'Dos', 'Tres']);
  });
  it('rechaza ajustes con claves desconocidas o tipos erróneos', async () => {
    for (const config of [{ rondas: '5' }, { robo: 1 }, { hackeo: true }, { pruebas: { inventada: {} } }, { pruebas: { artista: { puntos: 'mucho' } } }, [], 'x']) {
      const r = await C('POST', '/api/control/partida/nueva', { equipos: ['A', 'B'], config });
      expect(r.estado, JSON.stringify(config)).toBe(400);
    }
    expect((await C('POST', '/api/control/partida/nueva', { equipos: ['A'] })).estado).toBe(400);
    expect((await C('POST', '/api/control/partida/nueva', { equipos: ['A', 'B'], config: { rondas: 99 } })).estado).toBe(400);
  });
});

describe('copias por la red', () => {
  it('crear, listar y restaurar desde Control', async () => {
    await C('POST', '/api/control/accion', { id: 'e1', accion: { tipo: 'empezar' } });
    const copia = await C('POST', '/api/control/copias/crear', {});
    const nombre = copia.cuerpo.copia.nombre;
    expect((await C('GET', '/api/control/copias')).cuerpo.copias.map((c: { nombre: string }) => c.nombre)).toContain(nombre);
    await C('POST', '/api/control/accion', { id: 'e2', accion: { tipo: 'girar' } });
    expect(app.juego.partida.estado.fase).toBe('GIRANDO');

    const r = await C('POST', '/api/control/copias/restaurar', { nombre });
    expect(r.estado).toBe(200);
    expect(app.juego.partida.estado.fase).toBe('TURNO');
  });
  it('no restaura nombres inventados ni rutas', async () => {
    for (const nombre of ['../../etc/passwd', 'noexiste.sqlite', '', 5, null]) {
      expect((await C('POST', '/api/control/copias/restaurar', { nombre })).estado, String(nombre)).toBe(400);
    }
    expect((await C('POST', '/api/control/copias/restaurar', 'x')).estado).toBe(400);
  });
  it('tras restaurar, las ventanas abiertas reciben el estado restaurado', async () => {
    const pantalla = await conectar(srv.puertoControl, '/ws/pantalla');
    const { cuerpo } = await C('POST', '/api/control/copias/crear', {});
    await C('POST', '/api/control/accion', { id: 'a1', accion: { tipo: 'empezar' } });
    await pantalla.esperar((m) => m.datos.fase === 'TURNO');
    await C('POST', '/api/control/copias/restaurar', { nombre: cuerpo.copia.nombre });
    const ultimo = pantalla.mensajes.at(-1);
    expect(ultimo.datos.fase).toBe('INICIO');
  });
});

describe('borrar todos los datos', () => {
  it('exige escribir BORRAR', async () => {
    for (const cuerpo of [{}, { confirmacion: 'borrar' }, { confirmacion: true }, { confirmacion: 'BORRAR ' }, 'BORRAR']) {
      expect((await C('POST', '/api/control/borrar-todo', cuerpo)).estado, JSON.stringify(cuerpo)).toBe(400);
    }
    expect(app.catalogo.contar()).toBe(206);
  });
  it('con la confirmación borra y deja la app lista para empezar de cero', async () => {
    app.catalogo.anadir({ titulo: 'Zzz Propia', artista: 'Yo', anio: 2000 });
    await C('POST', '/api/control/accion', { id: 'b1', accion: { tipo: 'empezar' } });
    const r = await C('POST', '/api/control/borrar-todo', { confirmacion: 'BORRAR' });
    expect(r.estado).toBe(200);
    expect(app.catalogo.contar()).toBe(206);
    expect(app.catalogo.listar('Zzz Propia')).toEqual([]);
    expect(app.juego.partida.estado.fase).toBe('INICIO');
    expect((await C('GET', '/api/control/estado')).cuerpo.datos.fase).toBe('INICIO');
  });
});
