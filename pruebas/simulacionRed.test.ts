import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { azarConSemilla, type Azar } from '../juego';
import { iniciarServidores, type Servidores } from '../servidor/app';
import { Aplicacion } from '../servidor/aplicacion';
import { conectar, pedir, sockets, type Cliente } from './clienteRed';
import { comprobar, entero, jugadaNormal, jugadaRara, uno } from './reglas';

/*
 * Basura por la red: cada ruta de Control y de los móviles recibe cuerpos al azar. Son JSON válido pero con
 * formas raras: tipos cambiados, números extremos, textos larguísimos o con caracteres de control, claves como
 * __proto__, objetos anidados... La mitad lleva los nombres de campo de verdad, para llegar más hondo.
 *
 * Ninguna petición puede acabar en 500: eso es una excepción sin controlar. Y al terminar, el servidor sigue
 * sirviendo, los móviles siguen conectados y la partida sigue cumpliendo sus reglas.
 *
 * Fuera quedan Salir, Borrar todo y Spotify (con una cuenta conectada hablaría con Spotify de verdad).
 *
 *   PETICIONES=200 npx vitest run pruebas/simulacionRed.test.ts   → más basura por ruta
 */

const PETICIONES = Number(process.env.PETICIONES ?? 25);
/** ESTADISTICAS=archivo.txt apunta cuántas respuestas de cada código dio cada ruta: así se ve si la basura llega hondo. */
const ESTADISTICAS = process.env.ESTADISTICAS ?? null;
const cuentas = new Map<string, number>();
const CSV = readFileSync(new URL('../canciones.csv', import.meta.url), 'utf8');

// ---------- Basura ----------

const CLAVES = [
  'tipo', 'id', 'accion', 'intento', 'respuesta', 'acierto', 'ids', 'decada', 'delta', 'equipoId', 'decision', 'equipos',
  'config', 'pruebas', 'rondas', 'activa', 'puntos', 'segundos', 'priorizarPreferidas', 'nombre', 'texto', 'jugadorId',
  'persona', 'codigo', 'titulo', 'artista', 'anio', 'preferida', 'formato', 'abierta', 'ip', 'foto',
  '__proto__', 'constructor', 'prototype', 'toString', 'length', '0',
];
const TIPOS = [
  'empezar', 'girar', 'cambiarCancion', 'empezarPrueba', 'responder', 'tiempoAgotado', 'siguiente', 'ajustarPuntos', 'pausar',
  'reanudar', 'resolverEmpate', 'robar', 'orden', 'decada', 'dj', 'intento', 'ping', '', 'TURNO', 'compartida', 'desempate',
];
const TEXTOS = [
  '', ' ', 'a', 'e1', 'e2', 'e9', 'c1', 'c99999', 'ABCD', 'abcd', 'Equipo 1', 'Jugador 1', '🎄🎁', 'ñandú', '\u0000', '\u202e',
  '\n\n', '<script>alert(1)</script>', '../../etc/passwd', '%00', 'x'.repeat(31), 'x'.repeat(700), 'NaN', 'true', 'null',
  '{"a":1}', 'tele', 'ipad', 'auto', 'csv', 'texto', 'titulo;artista;anio\nUna;Otra;1985', '127.0.0.1', 'movil-0001',
];
const NUMEROS = [0, -0, 1, -1, 2, 3, 8, 9, 10, 30, 31, 999, 1950, 1985, 2020, 2101, 0.5, -0.5, 1e9, -1e9, 2 ** 31, 2 ** 53 + 2, 1e308, -1e308];

function primitiva(azar: Azar): unknown {
  const r = azar();
  if (r < 0.1) return null;
  if (r < 0.2) return azar() < 0.5;
  if (r < 0.5) return uno(azar, NUMEROS);
  return uno(azar, TEXTOS);
}

/** Asigna como propiedad propia: con `o[clave] = v`, la clave «__proto__» cambiaría el prototipo y no viajaría. */
const poner = (o: Record<string, unknown>, clave: string, valor: unknown) =>
  Object.defineProperty(o, clave, { value: valor, enumerable: true, writable: true, configurable: true });

function basura(azar: Azar, profundidad = 0): unknown {
  const r = azar();
  if (profundidad > 3 || r < 0.35) return primitiva(azar);
  if (r < 0.55) return Array.from({ length: entero(azar, 0, 4) }, () => basura(azar, profundidad + 1));
  const o: Record<string, unknown> = {};
  for (let i = entero(azar, 0, 5); i > 0; i--) poner(o, uno(azar, CLAVES), basura(azar, profundidad + 1));
  if (azar() < 0.6) poner(o, 'tipo', uno(azar, TIPOS));
  return o;
}

/** Los campos de verdad de una ruta, con valores raros. */
function casiValido(azar: Azar, campos: readonly string[]): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  for (const campo of campos) if (azar() < 0.85) poner(o, campo, basura(azar, 1));
  return o;
}

/** Estropea un cuerpo válido: un campo cambiado por basura, uno quitado o uno de más. */
function mutar(cuerpo: unknown, azar: Azar): unknown {
  if (cuerpo === null || typeof cuerpo !== 'object' || Array.isArray(cuerpo)) return basura(azar);
  const copia: Record<string, unknown> = { ...(cuerpo as Record<string, unknown>) };
  const claves = Object.keys(copia);
  const r = azar();
  if (r < 0.6 && claves.length > 0) poner(copia, uno(azar, claves), basura(azar, 1));
  else if (r < 0.8 && claves.length > 0) delete copia[uno(azar, claves)];
  else poner(copia, uno(azar, CLAVES), basura(azar, 1));
  return copia;
}

// ---------- Rutas ----------

const CONTROL_POST: Record<string, readonly string[]> = {
  '/api/control/accion': ['id', 'accion'],
  '/api/control/deshacer': ['id'],
  '/api/control/tiempo/sumar': ['segundos'],
  '/api/control/tiempo/reanudar': [],
  '/api/control/sala/entrada': ['abierta'],
  '/api/control/sala/anadir': ['nombre', 'equipoId'],
  '/api/control/sala/anadir-varios': ['texto'],
  '/api/control/sala/liberar': ['jugadorId'],
  '/api/control/sala/deshacer-equipos': [],
  '/api/control/sala/cambiar': ['jugadorId', 'equipoId'],
  '/api/control/sala/renombrar': ['jugadorId', 'nombre'],
  '/api/control/sala/quitar': ['jugadorId'],
  '/api/control/sala/quitar-foto': ['jugadorId'],
  '/api/control/sala/repartir': [],
  '/api/control/partida/nueva': ['equipos', 'config'],
  '/api/control/partida/equipos': ['equipos'],
  '/api/control/canciones/anadir': ['titulo', 'artista', 'anio', 'preferida'],
  '/api/control/canciones/editar': ['id', 'titulo', 'artista', 'anio', 'preferida'],
  '/api/control/canciones/activar': ['id', 'activa'],
  '/api/control/canciones/borrar': ['id'],
  '/api/control/canciones/importar': ['texto'],
  '/api/control/canciones/previsualizar': ['texto'],
  '/api/control/boda/apuntar': ['titulo', 'artista'],
  '/api/control/boda/borrar': ['id'],
  '/api/control/copias/restaurar': ['nombre'],
  '/api/control/pantalla/formato': ['formato'],
  '/api/control/red/elegir': ['ip'],
  '/api/control/musica/sincronizar': [],
};

/** Rutas GET con un parámetro al azar (o ninguno). */
const CONTROL_GET = [
  '/api/control/estado', '/api/control/canciones?buscar=', '/api/control/canciones/exportar?formato=', '/api/control/boda',
  '/api/control/boda/exportar?formato=', '/api/control/copias', '/api/control/musica', '/api/control/musica/audio?id=',
  '/api/control/pantalla', '/api/control/pantalla/qr.svg', '/api/control/partida/info', '/api/control/qr.svg', '/api/control/red',
];

const JUGADORES_POST: Record<string, readonly string[]> = {
  '/api/unirse': ['codigo', 'jugadorId', 'persona'],
  '/api/soltar': ['codigo', 'jugadorId'],
  '/api/foto': ['codigo', 'jugadorId', 'foto'],
  '/api/foto/borrar': ['codigo', 'jugadorId'],
};
const JUGADORES_GET = ['/api/sala?codigo=', '/fotos/', '/api/pantalla/red?llave=', '/api/pantalla/qr.svg?llave=', '/pantalla?llave='];

// ---------- Montaje ----------

let raiz: string;
let app: Aplicacion;
let srv: Servidores;
/** Lo que respondió con 500, con la ruta y el cuerpo, para poder repetirlo. */
const errores: string[] = [];

beforeAll(async () => {
  raiz = mkdtempSync(join(tmpdir(), 'ruleta-basura-'));
  app = Aplicacion.abrir(raiz, { csvInicial: CSV });
  srv = await iniciarServidores({
    aplicacion: app,
    ips: () => ['127.0.0.1'],
    puertoControl: 0,
    puertoJugadores: 0,
    direccionJugadores: '127.0.0.1',
    // Sin límites por IP: si no, a la tercera petición todo sería «demasiadas peticiones» y no se probaría nada.
    limites: { entradas: [1e6, 1e6], mensajes: [1e6, 1e6], fallosDeCodigo: [1e6, 1e6] },
  });
});
afterAll(async () => {
  if (ESTADISTICAS !== null) writeFileSync(ESTADISTICAS, [...cuentas.entries()].sort().map(([k, v]) => `${String(v).padStart(5)}  ${k}`).join('\n') + '\n');
  for (const s of sockets.splice(0)) s.terminate();
  await srv.cerrar();
  app.cerrar();
  rmSync(raiz, { recursive: true, force: true });
});

let unico = 0;

/** Un cuerpo que la ruta aceptaría, con ids reales sacados de la partida, la lista y el catálogo de ahora. */
function valido(ruta: string, azar: Azar): unknown {
  const e = app.juego.partida.estado;
  const gente = app.juego.sala.listar();
  const alguien = gente.length > 0 ? uno(azar, gente).id : 'nadie';
  const equipo = azar() < 0.8 ? uno(azar, e.equipos).id : '';
  const canciones = app.catalogo.listar();
  const cancion = canciones.length > 0 ? uno(azar, canciones).id : 1;
  const anio = entero(azar, 1950, 2025);
  switch (ruta) {
    case '/api/control/accion':
      return { id: `v${++unico}`, accion: azar() < 0.85 ? jugadaNormal(e, azar) : jugadaRara(e, azar) };
    case '/api/control/deshacer':
      return { id: `v${++unico}` };
    case '/api/control/sala/entrada':
      return { abierta: azar() < 0.7 };
    case '/api/control/sala/anadir':
      return { nombre: `Persona ${++unico}`, equipoId: equipo };
    case '/api/control/sala/anadir-varios':
      return { texto: `Varios ${++unico}\nVarios ${++unico}, Varios ${++unico}` };
    case '/api/control/sala/liberar':
    case '/api/control/sala/quitar':
    case '/api/control/sala/quitar-foto':
      return { jugadorId: alguien };
    case '/api/control/sala/cambiar':
      return { jugadorId: alguien, equipoId: equipo };
    case '/api/control/sala/renombrar':
      return { jugadorId: alguien, nombre: `Renombrada ${++unico}` };
    case '/api/control/partida/nueva': {
      const pruebas = Object.fromEntries(['cronologia', 'artista', 'titulo', 'decada', 'continua'].map((p) => [p, { activa: azar() < 0.7 }]));
      return { equipos: Array.from({ length: entero(azar, 2, 4) }, (_, i) => `Equipo ${i + 1}`), config: { rondas: entero(azar, 1, 3), pruebas } };
    }
    case '/api/control/partida/equipos':
      return { equipos: Array.from({ length: entero(azar, 2, 5) }, (_, i) => `Grupo ${i + 1}`) };
    case '/api/control/canciones/anadir':
      return { titulo: `Nueva ${++unico}`, artista: 'Alguien', anio };
    case '/api/control/canciones/editar':
      return { id: cancion, titulo: `Editada ${++unico}`, artista: 'Alguien', anio };
    case '/api/control/canciones/activar':
      return { id: cancion, activa: azar() < 0.6 };
    case '/api/control/canciones/borrar':
      return { id: cancion };
    case '/api/control/canciones/importar':
    case '/api/control/canciones/previsualizar':
      return { texto: `Importada ${++unico}, Alguien, ${anio}\nOtra ${unico}, Nadie, ${anio}` };
    case '/api/control/boda/apuntar':
      return { titulo: `Boda ${++unico}`, artista: 'Alguien' };
    case '/api/control/boda/borrar': {
      const boda = app.boda.listar();
      return { id: boda.length > 0 ? uno(azar, boda).id : 1 };
    }
    case '/api/control/copias/restaurar': {
      const copias = app.listarCopias();
      return { nombre: copias.length > 0 ? uno(azar, copias).nombre : 'ninguna' };
    }
    case '/api/control/pantalla/formato':
      return { formato: uno(azar, ['tele', 'ipad', 'auto']) };
    case '/api/control/red/elegir':
      return { ip: '127.0.0.1' };
    case '/api/unirse': {
      const libre = gente.find((j) => !j.conMovil);
      return { codigo: app.juego.sesion.codigo, jugadorId: `movil-fz-${++unico}`, persona: libre?.publico ?? 'nadie' };
    }
    case '/api/soltar':
    case '/api/foto/borrar':
      return { codigo: app.juego.sesion.codigo, jugadorId: alguien };
    case '/api/foto':
      return { codigo: app.juego.sesion.codigo, jugadorId: alguien, foto: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' };
    default:
      return {};
  }
}

/** La mitad de las veces un cuerpo que valdría; la otra, ese mismo cuerpo estropeado (o basura pura). */
const cuerpoAlAzar = (ruta: string, azar: Azar) => {
  const r = azar();
  if (r < 0.45) return valido(ruta, azar);
  if (r < 0.9) return mutar(valido(ruta, azar), azar);
  return basura(azar);
};

async function lanzar(puerto: number, metodo: 'GET' | 'POST', ruta: string, cuerpo?: unknown): Promise<void> {
  const r = await pedir(puerto, metodo, ruta, cuerpo);
  const clave = `${metodo} ${ruta.split('?')[0]} → ${r.estado}`;
  cuentas.set(clave, (cuentas.get(clave) ?? 0) + 1);
  if (r.estado >= 500) errores.push(`${r.estado} ${metodo} ${ruta} ${cuerpo === undefined ? '' : JSON.stringify(cuerpo).slice(0, 300)}`);
}

/** Un móvil de verdad dentro de la partida: el DJ lo apunta y el móvil elige ese nombre. */
async function movilDentro(n: number, equipoId: string): Promise<Cliente> {
  const nombre = `Móvil de prueba ${n}`;
  await pedir(srv.puertoControl, 'POST', '/api/control/sala/anadir', { nombre, equipoId });
  const persona = app.juego.sala.listar().find((j) => j.nombre === nombre);
  const jugadorId = `movil-basura-${n}`;
  const r = await pedir(srv.puertoJugadores, 'POST', '/api/unirse', { codigo: app.juego.sesion.codigo, jugadorId, persona: persona?.publico });
  expect(r.estado, JSON.stringify(r.cuerpo)).toBe(200);
  const c = await conectar(srv.puertoJugadores, `/ws/jugador?id=${jugadorId}&codigo=${app.juego.sesion.codigo}`);
  await c.esperar((m) => m.tipo === 'estado');
  return c;
}

const vivo = async (c: Cliente) => {
  c.enviar({ tipo: 'ping' });
  await c.esperar((m) => m.tipo === 'pong', 5000);
};

// ---------- Pruebas ----------

describe('basura por la red', () => {
  it('ninguna ruta de Control responde 500 a cuerpos raros', async () => {
    errores.length = 0;
    const azar = azarConSemilla(101);
    // Primero, basura pura en cada ruta.
    for (const [ruta, campos] of Object.entries(CONTROL_POST)) {
      for (let i = 0; i < PETICIONES / 2; i++) await lanzar(srv.puertoControl, 'POST', ruta, azar() < 0.5 ? basura(azar) : casiValido(azar, campos));
    }
    // Después, las rutas en cualquier orden con cuerpos que valdrían o casi: así se llega a los caminos de verdad
    // (borrar canciones y luego crear partida, restaurar una copia en plena partida, cambiar equipos ya empezada...).
    const rutas = Object.keys(CONTROL_POST);
    for (let i = 0; i < PETICIONES * rutas.length; i++) {
      const ruta = uno(azar, rutas);
      await lanzar(srv.puertoControl, 'POST', ruta, cuerpoAlAzar(ruta, azar));
      if (i % 10 === 0) comprobar(app.juego.partida.estado);
    }
    for (const ruta of CONTROL_GET) {
      for (let i = 0; i < PETICIONES / 5; i++) {
        const valor = ruta.endsWith('=') ? encodeURIComponent(String(primitiva(azar))) : '';
        await lanzar(srv.puertoControl, 'GET', ruta + valor);
      }
    }
    expect(errores).toEqual([]);
    comprobar(app.juego.partida.estado);
    expect((await pedir(srv.puertoControl, 'GET', '/api/control/estado')).estado).toBe(200);
  }, 120_000);

  it('ninguna ruta de los móviles responde 500, y la de fotos no sirve nada fuera de su carpeta', async () => {
    errores.length = 0;
    const azar = azarConSemilla(202);
    for (const [ruta, campos] of Object.entries(JUGADORES_POST)) {
      for (let i = 0; i < PETICIONES / 2; i++) await lanzar(srv.puertoJugadores, 'POST', ruta, azar() < 0.5 ? basura(azar) : casiValido(azar, campos));
    }
    const rutas = Object.keys(JUGADORES_POST);
    for (let i = 0; i < PETICIONES * rutas.length; i++) {
      const ruta = uno(azar, rutas);
      await lanzar(srv.puertoJugadores, 'POST', ruta, cuerpoAlAzar(ruta, azar));
    }
    await lanzar(srv.puertoJugadores, 'GET', `/api/sala?codigo=${app.juego.sesion.codigo}`);
    for (const ruta of JUGADORES_GET) {
      for (let i = 0; i < PETICIONES / 5; i++) await lanzar(srv.puertoJugadores, 'GET', ruta + encodeURIComponent(String(primitiva(azar))));
    }
    for (const intento of ['..%2F..%2Fruleta.sqlite', '..%2Fspotify.json', '%2e%2e%2fruleta.sqlite', '0123456789abcdef.jpg%00.sqlite']) {
      const r = await pedir(srv.puertoJugadores, 'GET', `/fotos/${intento}`);
      expect(r.estado, intento).toBe(404);
    }
    expect(errores).toEqual([]);
  }, 120_000);

  it('mensajes raros por WebSocket no tumban a nadie ni cambian la partida', async () => {
    errores.length = 0;
    const azar = azarConSemilla(303);
    await pedir(srv.puertoControl, 'POST', '/api/control/partida/nueva', { equipos: ['Uno', 'Dos'], config: {} });
    // La basura anterior pudo llenar algún equipo (10 como máximo): se vacían para que quepan los móviles de prueba.
    await pedir(srv.puertoControl, 'POST', '/api/control/sala/deshacer-equipos', {});
    const moviles = [await movilDentro(1, 'e1'), await movilDentro(2, 'e2')];
    const control = await conectar(srv.puertoControl, '/ws/control');
    const pantalla = await conectar(srv.puertoControl, '/ws/pantalla');
    const antes = structuredClone(app.juego.partida.estado);

    for (let i = 0; i < PETICIONES * 8; i++) {
      const destino = uno(azar, [...moviles, control, pantalla]);
      const r = azar();
      // Con la forma de un intento de verdad, pero lo de dentro al azar: en INICIO un móvil no puede hacer nada.
      const mensaje = r < 0.15 ? primitiva(azar) : r < 0.6 ? basura(azar) : { tipo: 'intento', id: azar() < 0.5 ? `b${i}` : basura(azar, 2), intento: basura(azar, 1) };
      const texto = JSON.stringify(mensaje);
      // Más de 4 KB cierra la conexión a propósito (tiene su propia prueba); aquí se busca otra cosa.
      if (texto.length > 3500) continue;
      destino.socket.send(texto);
    }
    for (const c of moviles) {
      await vivo(c);
      expect(c.socket.readyState).toBe(WebSocket.OPEN);
    }
    // En INICIO un móvil no puede hacer nada: la partida tiene que seguir exactamente igual.
    expect(app.juego.partida.estado).toEqual(antes);
    comprobar(app.juego.partida.estado);
    expect(errores).toEqual([]);
  }, 120_000);

  it('después de toda la basura, una partida normal sigue funcionando', async () => {
    let n = 0;
    const dj = async (accion: unknown) => {
      const r = await pedir(srv.puertoControl, 'POST', '/api/control/accion', { id: `fin-${++n}`, accion });
      expect(r.estado, JSON.stringify(r.cuerpo)).toBe(200);
    };
    await pedir(srv.puertoControl, 'POST', '/api/control/partida/nueva', { equipos: ['Uno', 'Dos'], config: { rondas: 1 } });
    await dj({ tipo: 'empezar' });
    for (let turno = 0; turno < 2; turno++) {
      await dj({ tipo: 'girar' });
      await dj({ tipo: 'empezarPrueba' });
      await dj({ tipo: 'responder', respuesta: { tipo: 'dj', acierto: turno === 0 } });
      await dj({ tipo: 'siguiente' });
    }
    expect(app.juego.partida.estado.fase).toBe('FINAL');
    expect(app.juego.partida.estado.ganadores).toEqual(['e1']);
    comprobar(app.juego.partida.estado);
  }, 120_000);
});
