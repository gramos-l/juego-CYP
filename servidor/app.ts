import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { join } from 'node:path';
import { createReadStream, existsSync, statSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import QRCode from 'qrcode';
import type { WebSocket } from 'ws';
import { azarConSemilla } from '../juego';
import type { Aplicacion } from './aplicacion';
import { validarAccion, validarConfigParcial, validarIdAccion, validarIdNumerico, validarIntento, esObjeto, esTexto } from './entradas';
import type { Juego } from './juego';
import { MAX_BYTES_FOTO } from './imagen';
import { listarAudios, emparejar, rutaSegura, tipoDeAudio } from './musica';
import { MAX_JUGADORES_POR_EQUIPO } from './sala';
import { AjustesPantalla, type MensajePantallaConFormato } from './pantalla';
import { Red } from './red';
import { registrarSpotify, trasAccion } from './spotify/rutas';
import { Limitador, codigoCoincide, direccionesLocales, hostValido, hostsPermitidos, origenValido } from './seguridad';

/*
 * Dos servidores, a propósito:
 *  - CONTROL (127.0.0.1): Control, Pantalla y todo lo que cambia la partida. Solo accesible desde el propio Mac.
 *  - JUGADORES (red local): solo entrar con el QR y las tres acciones de un móvil.
 * Así un invitado no puede abrir Control aunque conozca la dirección: no existe en su puerto.
 * Excepción: la Pantalla también se puede abrir desde un iPad por la red, pero solo con la llave
 * que enseña Control (ver `pantalla.ts`). Es de solo lectura: no cambia nada de la partida.
 */

export interface OpcionesServidores {
  /** Partida actual. Se puede omitir si se da `aplicacion`. */
  obtenerJuego?: () => Juego;
  /** La aplicación completa: activa las rutas de canciones, partida nueva, copias y borrado. */
  aplicacion?: Aplicacion;
  /** IPs locales que se aceptan como `Host` en el puerto de jugadores. */
  ips?: () => string[];
  puertoControl?: number;
  puertoJugadores?: number;
  /** Dirección donde escucha el puerto de jugadores. Por defecto, todas las interfaces. */
  direccionJugadores?: string;
  alSalir?: () => void;
  /**
   * Si es true, al empezar una prueba (o al cambiar de canción durante ella) el servidor pone esa canción en
   * el Spotify del DJ. Solo lo activa el arranque real.
   */
  spotifyAutomatico?: boolean;
  /** Carpeta donde se guardan las fotos. Si no se da, se toma de `aplicacion`; sin ella no hay fotos. */
  carpetaFotos?: string;
  /** Selección de IP para el QR. Si no se da, se crea una con las IPs locales. */
  red?: Red;
  /** Carpetas con las páginas compiladas. Si no existen, se muestra un aviso en su lugar. */
  estaticos?: { control: string; jugador: string; pantalla?: string };
  /** Formato y llave de la Pantalla. Si no se da, se crea uno con una llave aleatoria. */
  pantalla?: AjustesPantalla;
  /** Límites por IP como [ráfaga, por segundo]. Se cambian en las pruebas. */
  limites?: { entradas?: [number, number]; mensajes?: [number, number]; fallosDeCodigo?: [number, number] };
}

export interface Servidores {
  puertoControl: number;
  puertoJugadores: number;
  /** Llamar tras cambiar de partida: reengancha los avisos y cierra los móviles de la anterior. */
  juegoCambiado: () => void;
  cerrar: () => Promise<void>;
}

/** Las mismas opciones, con `obtenerJuego` ya resuelto. */
type OpcionesInternas = Omit<OpcionesServidores, 'obtenerJuego' | 'red' | 'pantalla'> & {
  obtenerJuego: () => Juego;
  red: Red;
  pantalla: AjustesPantalla;
};

/** Lo que recibe cada Pantalla: la vista de la partida y el formato elegido por el DJ. */
const mensajePantalla = (opciones: OpcionesInternas): MensajePantallaConFormato => ({
  ...opciones.obtenerJuego().mensajePantalla(),
  formato: opciones.pantalla.formato,
});

const CIERRE_CODIGO_ANTIGUO = 4410;
const CIERRE_NO_AUTORIZADO = 4403;

/** Un equipo, o texto vacío para «sin equipo». Que exista lo comprueba la sala. */
const esEquipo = (x: unknown): x is string => typeof x === 'string' && x.length <= 64;

type Respuesta = { ok: true } | { ok: false; error: string };

function responder(reply: FastifyReply, r: Respuesta, errorHttp = 400) {
  return reply.code(r.ok ? 200 : errorHttp).send(r);
}

const puertoDe = (app: FastifyInstance): number => (app.server.address() as AddressInfo | null)?.port ?? 0;

function enviar(socket: WebSocket, mensaje: unknown): void {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(mensaje));
}

/** Rechaza peticiones cuyo Host u Origin no sean los del propio servidor. */
function protegerHostYOrigen(app: FastifyInstance, permitidos: () => Set<string>): void {
  app.addHook('onRequest', async (req, reply) => {
    const lista = permitidos();
    if (!hostValido(req.headers.host, lista)) return reply.code(403).send({ ok: false, error: 'Host no permitido.' });
    if (!origenValido(req.headers.origin, lista)) return reply.code(403).send({ ok: false, error: 'Origen no permitido.' });
    return undefined;
  });
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self' ws:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const PAGINA_SIN_COMPILAR =
  '<!doctype html><meta charset="utf-8"><title>La Ruleta</title><body style="font:20px system-ui;padding:2rem">' +
  '<h1>Falta compilar la interfaz</h1><p>Ejecuta <code>npm run build</code> y vuelve a abrir esta página.</p>';

/** Sirve las páginas compiladas de una carpeta; si falta, enseña un aviso en lugar de fallar. */
async function servirPaginas(app: FastifyInstance, carpeta: string | undefined, paginas: Record<string, string>): Promise<void> {
  if (carpeta && existsSync(carpeta)) {
    // Los HTML nunca se guardan en caché: son los que apuntan a los JS con hash, y si el navegador conserva uno viejo
    // sigue mostrando la versión anterior del juego tras recompilar. Lo demás lleva hash en el nombre: 1 hora basta.
    await app.register(fastifyStatic, {
      root: carpeta, index: false, wildcard: true, cacheControl: true, maxAge: '1h',
      setHeaders: (res, ruta) => { if (ruta.endsWith('.html')) res.header('cache-control', 'no-cache'); },
    });
    for (const [ruta, archivo] of Object.entries(paginas)) {
      app.get(ruta, async (_req, reply) => reply.header('cache-control', 'no-store').sendFile(archivo));
    }
    return;
  }
  for (const ruta of Object.keys(paginas)) {
    app.get(ruta, async (_req, reply) => reply.type('text/html; charset=utf-8').send(PAGINA_SIN_COMPILAR));
  }
}

async function crearBase(permitidos: () => Set<string>): Promise<FastifyInstance> {
  const app = Fastify({ logger: false, bodyLimit: 8 * 1024, trustProxy: false });
  await app.register(websocket, { options: { maxPayload: 4 * 1024 } });
  protegerHostYOrigen(app, permitidos);
  app.addHook('onSend', async (_req, reply) => {
    reply.header('content-security-policy', CSP);
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-frame-options', 'DENY');
  });
  app.setErrorHandler((error, _req, reply) => {
    const estado = (error as { statusCode?: number }).statusCode ?? 500;
    // Nunca se devuelve el texto interno del error: puede llevar datos de la partida.
    reply.code(estado >= 400 && estado < 500 ? estado : 500).send({ ok: false, error: estado < 500 ? 'Petición no válida.' : 'Error interno.' });
  });
  return app;
}

// ---------- Servidor de jugadores (red local) ----------

const FOTO_VALIDA = /^[0-9a-f]{16}\.jpg$/;

/** Sirve las fotos por su identificador público (16 hex). No hay forma de pedir otra ruta del disco. */
function rutaDeFotos(app: FastifyInstance, carpeta: string | undefined): void {
  app.get('/fotos/:archivo', async (req, reply) => {
    const { archivo } = req.params as { archivo: string };
    const ruta = carpeta !== undefined && FOTO_VALIDA.test(archivo) ? join(carpeta, archivo) : null;
    if (ruta === null || !existsSync(ruta)) return reply.code(404).send({ ok: false, error: 'No hay foto.' });
    return reply
      .header('content-type', 'image/jpeg')
      .header('cache-control', 'private, max-age=31536000, immutable') // la URL lleva ?v=: una foto nueva es otra URL
      .header('x-content-type-options', 'nosniff')
      .send(createReadStream(ruta));
  });
}

/**
 * La Pantalla por la red, para un iPad. Todo pide la llave: la página en sí no tiene secretos, pero la vista
 * lleva el código de la sala y la lista de invitados. La página y sus archivos se compilan aparte (dist/pantalla,
 * bajo /pantalla/) para no mezclar en este puerto nada de Control.
 */
async function registrarPantallaEnRed(app: FastifyInstance, opciones: OpcionesInternas, pantallas: Set<WebSocket>): Promise<void> {
  const carpeta = opciones.estaticos?.pantalla;
  if (carpeta && existsSync(carpeta)) {
    await app.register(fastifyStatic, { root: carpeta, prefix: '/pantalla/', decorateReply: false, index: false, maxAge: '1h' });
    app.get('/pantalla', async (_req, reply) =>
      reply.type('text/html; charset=utf-8').header('cache-control', 'no-store').send(createReadStream(join(carpeta, 'pantalla.html'))));
  } else {
    app.get('/pantalla', async (_req, reply) => reply.type('text/html; charset=utf-8').send(PAGINA_SIN_COMPILAR));
  }

  const conLlave = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!opciones.pantalla.llaveValida((req.query as { llave?: unknown }).llave)) {
      return reply.code(403).send({ ok: false, error: 'Falta la llave de la Pantalla. Escanea el QR del DJ.' });
    }
    return undefined;
  };
  app.get('/api/pantalla/red', { preValidation: conLlave }, async () => ({ ok: true, url: opciones.red.estado(false).url }));
  app.get('/api/pantalla/qr.svg', { preValidation: conLlave }, async (_req, reply) => {
    const url = opciones.red.urlDeEntrada(opciones.obtenerJuego().sesion.codigo);
    if (!url) return reply.code(404).send({ ok: false, error: 'No hay red.' });
    const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return reply.header('content-type', 'image/svg+xml').header('cache-control', 'no-store').send(svg);
  });
  // Sin llave se rechaza antes de abrir el WebSocket.
  app.get('/ws/pantalla', { websocket: true, preValidation: conLlave }, (socket) => {
    pantallas.add(socket);
    enviar(socket, { tipo: 'estado', datos: mensajePantalla(opciones) });
    socket.on('close', () => pantallas.delete(socket));
  });
}

async function crearAppJugadores(
  opciones: OpcionesInternas,
  moviles: Map<WebSocket, string>,
  pantallas: Set<WebSocket>,
): Promise<FastifyInstance> {
  const ips = opciones.ips ?? direccionesLocales;
  let app: FastifyInstance;
  const permitidos = () => hostsPermitidos(puertoDe(app), ips());
  app = await crearBase(permitidos);

  // Un fallo de código cuesta mucho más que una petición normal: se frena adivinar.
  await servirPaginas(app, opciones.estaticos?.jugador, { '/': 'index.html' });

  const limites = opciones.limites ?? {};
  const fallosDeCodigo = new Limitador(...(limites.fallosDeCodigo ?? [10, 10 / 60]));
  const entradas = new Limitador(...(limites.entradas ?? [20, 2]));
  const mensajes = new Limitador(...(limites.mensajes ?? [40, 10]));

  /** true si esta IP ya ha agotado sus intentos fallidos de código. */
  const bloqueadaPorCodigo = (ip: string): boolean => fallosDeCodigo.disponibles(ip) < 1;
  /** Comprueba el código y, si falla, gasta un intento de esa IP. */
  const codigoOk = (req: FastifyRequest, recibido: unknown): boolean => {
    const correcto = codigoCoincide(recibido, opciones.obtenerJuego().sesion.codigo);
    if (!correcto) fallosDeCodigo.permitir(req.ip);
    return correcto;
  };

  rutaDeFotos(app, opciones.carpetaFotos);
  await registrarPantallaEnRed(app, opciones, pantallas);
  // La foto llega como JPEG en el cuerpo. El identificador privado y el código van en cabeceras, no en la URL.
  app.addContentTypeParser('image/jpeg', { parseAs: 'buffer', bodyLimit: MAX_BYTES_FOTO }, (_req, cuerpo, hecho) => hecho(null, cuerpo));
  const jugadorDeFoto = (req: FastifyRequest): string | null => {
    const id = req.headers['x-jugador'];
    return typeof id === 'string' && codigoOk(req, req.headers['x-codigo']) ? id : null;
  };
  app.post('/api/foto', { bodyLimit: MAX_BYTES_FOTO }, async (req, reply) => {
    if (!entradas.permitir(req.ip)) return reply.code(429).send({ ok: false, error: 'Demasiado rápido.' });
    if (bloqueadaPorCodigo(req.ip)) return reply.code(429).send({ ok: false, error: 'Demasiados intentos.' });
    const id = jugadorDeFoto(req);
    if (id === null || opciones.carpetaFotos === undefined) return reply.code(403).send({ ok: false, error: 'No autorizado.' });
    const r = opciones.obtenerJuego().guardarFoto(id, req.body, opciones.carpetaFotos);
    return r.ok ? r : reply.code(400).send(r);
  });
  app.post('/api/foto/borrar', async (req, reply) => {
    if (!entradas.permitir(req.ip)) return reply.code(429).send({ ok: false, error: 'Demasiado rápido.' });
    const id = jugadorDeFoto(req);
    if (id === null || opciones.carpetaFotos === undefined) return reply.code(403).send({ ok: false, error: 'No autorizado.' });
    opciones.obtenerJuego().quitarFoto(id, opciones.carpetaFotos);
    return { ok: true };
  });

  app.get('/api/sala', async (req, reply) => {
    if (bloqueadaPorCodigo(req.ip)) return reply.code(429).send({ ok: false, error: 'Demasiados intentos.' });
    const { codigo } = req.query as { codigo?: unknown };
    if (!codigoOk(req, codigo)) return reply.code(403).send({ ok: false, error: 'Código incorrecto.' });
    const juego = opciones.obtenerJuego();
    const jugadores = juego.sala.listar();
    return {
      ok: true,
      entradaAbierta: juego.sala.entradaAbierta(),
      // Solo el identificador público: el del móvil de cada uno es privado.
      personas: jugadores.map((j) => ({ id: j.publico, nombre: j.nombre, ocupada: j.conMovil })),
    };
  });

  app.post('/api/unirse', async (req, reply) => {
    if (!entradas.permitir(req.ip)) return reply.code(429).send({ ok: false, error: 'Demasiado rápido.' });
    if (bloqueadaPorCodigo(req.ip)) return reply.code(429).send({ ok: false, error: 'Demasiados intentos.' });
    const cuerpo = req.body;
    if (!esObjeto(cuerpo) || !esTexto(cuerpo.jugadorId, 64) || !esTexto(cuerpo.persona, 64)) {
      return reply.code(400).send({ ok: false, error: 'Datos no válidos.' });
    }
    if (!codigoOk(req, cuerpo.codigo)) return reply.code(403).send({ ok: false, error: 'Código incorrecto.' });

    const juego = opciones.obtenerJuego();
    const r = juego.cambiarSala((sala) => sala.elegir(cuerpo.jugadorId as string, cuerpo.persona));
    if (!r.ok) return reply.code(409).send(r);
    return { ok: true, nuevo: r.nuevo, jugador: r.jugador };
  });

  /** «No soy yo»: el móvil suelta su nombre para elegir otro. */
  app.post('/api/soltar', async (req, reply) => {
    if (!entradas.permitir(req.ip)) return reply.code(429).send({ ok: false, error: 'Demasiado rápido.' });
    if (bloqueadaPorCodigo(req.ip)) return reply.code(429).send({ ok: false, error: 'Demasiados intentos.' });
    const cuerpo = req.body;
    if (!esObjeto(cuerpo) || !esTexto(cuerpo.jugadorId, 64)) return reply.code(400).send({ ok: false, error: 'Datos no válidos.' });
    if (!codigoOk(req, cuerpo.codigo)) return reply.code(403).send({ ok: false, error: 'Código incorrecto.' });
    const juego = opciones.obtenerJuego();
    const id = cuerpo.jugadorId;
    if (!juego.sala.entradaAbierta()) return reply.code(409).send({ ok: false, error: 'La entrada está cerrada. Pídeselo al DJ.' });
    return responder(reply, juego.cambiarSala((s) => s.liberar(id)) ? { ok: true } : { ok: false, error: 'No estás en esta partida.' });
  });

  app.get('/ws/jugador', { websocket: true }, (socket, req) => {
    const { id, codigo } = req.query as { id?: unknown; codigo?: unknown };
    const juego = opciones.obtenerJuego();
    if (bloqueadaPorCodigo(req.ip) || !codigoOk(req, codigo) || typeof id !== 'string' || !juego.sala.obtener(id)) {
      socket.close(CIERRE_NO_AUTORIZADO, 'No autorizado');
      return;
    }
    moviles.set(socket, id);
    const mensaje = juego.mensajeJugador(id);
    if (mensaje) enviar(socket, { tipo: 'estado', datos: mensaje });

    socket.on('message', (bruto: Buffer) => {
      if (!mensajes.permitir(req.ip)) {
        enviar(socket, { tipo: 'error', error: 'Demasiado rápido.' });
        return;
      }
      let datos: unknown;
      try {
        datos = JSON.parse(bruto.toString('utf8'));
      } catch {
        enviar(socket, { tipo: 'error', error: 'Mensaje no válido.' });
        return;
      }
      if (!esObjeto(datos)) return;
      if (datos.tipo === 'ping') {
        enviar(socket, { tipo: 'pong' });
        return;
      }
      if (datos.tipo === 'boda') {
        const r = opciones.obtenerJuego().proponerBoda(id, datos.titulo, datos.artista);
        enviar(socket, { tipo: 'boda', ok: r.ok, ...(r.ok ? {} : { error: r.error }) });
        return;
      }
      if (datos.tipo !== 'intento') return;
      const idAccion = validarIdAccion(datos.id);
      const intento = validarIntento(datos.intento);
      if (!idAccion || !intento) {
        enviar(socket, { tipo: 'resultado', id: datos.id, ok: false, error: 'Acción no válida.' });
        return;
      }
      const r = opciones.obtenerJuego().intentar(id, idAccion, intento);
      enviar(socket, { tipo: 'resultado', id: idAccion, ...r });
    });
    socket.on('close', () => moviles.delete(socket));
  });

  return app;
}

// ---------- Servidor de Control y Pantalla (solo este Mac) ----------

async function crearAppControl(
  opciones: OpcionesInternas,
  pantallas: Set<WebSocket>,
  controles: Set<WebSocket>,
  moviles: Map<WebSocket, string>,
): Promise<FastifyInstance> {
  let app: FastifyInstance;
  app = await crearBase(() => hostsPermitidos(puertoDe(app), []));
  const juego = () => opciones.obtenerJuego();
  await servirPaginas(app, opciones.estaticos?.control, { '/': 'control.html', '/pantalla': 'pantalla.html' });

  rutaDeFotos(app, opciones.carpetaFotos);
  app.post('/api/control/sala/quitar-foto', async (req, reply) => {
    const id = esObjeto(req.body) && esTexto(req.body.jugadorId, 64) ? req.body.jugadorId : null;
    if (id === null || opciones.carpetaFotos === undefined) return reply.code(400).send({ ok: false, error: 'Datos no válidos.' });
    return juego().quitarFoto(id, opciones.carpetaFotos) ? { ok: true } : reply.code(404).send({ ok: false, error: 'Esa persona no existe.' });
  });

  app.get('/api/control/red', async (req) => {
    // Pantalla pasa `?consumir=0` para leer la dirección sin llevarse el aviso de Control.
    const consumir = (req.query as { consumir?: unknown }).consumir !== '0';
    // Móviles con la página abierta ahora mismo (personas distintas), para la prueba de conexión.
    const conectados = new Set(moviles.values()).size;
    return { ok: true, ...opciones.red.estado(consumir), conectados };
  });
  app.post('/api/control/red/elegir', async (req, reply) => {
    if (!esObjeto(req.body)) return reply.code(400).send({ ok: false, error: 'Datos no válidos.' });
    return responder(reply, opciones.red.elegir(req.body.ip));
  });
  /** El QR lleva IP del Mac, puerto de jugadores y código de sala (nunca localhost). */
  app.get('/api/control/qr.svg', async (_req, reply) => {
    const url = opciones.red.urlDeEntrada(juego().sesion.codigo);
    if (!url) return reply.code(404).send({ ok: false, error: 'No hay red.' });
    const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return reply.header('content-type', 'image/svg+xml').header('cache-control', 'no-store').send(svg);
  });

  app.get('/ws/pantalla', { websocket: true }, (socket) => {
    pantallas.add(socket);
    enviar(socket, { tipo: 'estado', datos: mensajePantalla(opciones) });
    socket.on('close', () => pantallas.delete(socket));
  });

  /** Para abrir la Pantalla en el iPad: el enlace con la llave, su QR y el formato elegido. */
  const enlacePantalla = (): string | null => {
    const { url } = opciones.red.estado(false);
    return url ? `${url}/pantalla?llave=${opciones.pantalla.llave}` : null;
  };
  app.get('/api/control/pantalla', async () => ({ ok: true, formato: opciones.pantalla.formato, url: enlacePantalla() }));
  app.get('/api/control/pantalla/qr.svg', async (_req, reply) => {
    const url = enlacePantalla();
    if (!url) return reply.code(404).send({ ok: false, error: 'No hay red.' });
    const svg = await QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return reply.header('content-type', 'image/svg+xml').header('cache-control', 'no-store').send(svg);
  });
  app.post('/api/control/pantalla/formato', async (req, reply) => {
    const r = opciones.pantalla.elegir(esObjeto(req.body) ? req.body.formato : undefined);
    if (r.ok) for (const s of pantallas) enviar(s, { tipo: 'estado', datos: mensajePantalla(opciones) });
    return responder(reply, r);
  });
  app.get('/ws/control', { websocket: true }, (socket) => {
    controles.add(socket);
    enviar(socket, { tipo: 'estado', datos: juego().mensajeControl() });
    socket.on('close', () => controles.delete(socket));
  });

  app.get('/api/control/estado', async () => ({ ok: true, datos: juego().mensajeControl() }));

  app.post('/api/control/accion', async (req, reply) => {
    const cuerpo = req.body;
    const id = esObjeto(cuerpo) ? validarIdAccion(cuerpo.id) : null;
    const accion = esObjeto(cuerpo) ? validarAccion(cuerpo.accion) : null;
    if (!id || !accion) return reply.code(400).send({ ok: false, error: 'Acción no válida.' });
    const r = juego().desdeControl(id, accion);
    if (r.ok && !r.duplicada && opciones.aplicacion && opciones.spotifyAutomatico) {
      const avisoSpotify = await trasAccion(opciones.aplicacion, accion);
      if (avisoSpotify) return reply.send({ ...r, avisoSpotify });
    }
    return responder(reply, r);
  });

  app.post('/api/control/deshacer', async (req, reply) => {
    const id = esObjeto(req.body) ? validarIdAccion(req.body.id) : null;
    if (!id) return reply.code(400).send({ ok: false, error: 'Identificador no válido.' });
    return responder(reply, juego().deshacerDesdeControl(id));
  });

  app.post('/api/control/tiempo/sumar', async () => {
    juego().sumarTiempo();
    return { ok: true };
  });
  app.post('/api/control/tiempo/reanudar', async () => {
    juego().reanudarReloj();
    return { ok: true };
  });

  // ---- Sala ----
  app.post('/api/control/sala/entrada', async (req, reply) => {
    if (!esObjeto(req.body) || typeof req.body.abierta !== 'boolean') return reply.code(400).send({ ok: false, error: 'Datos no válidos.' });
    const abierta = req.body.abierta;
    juego().cambiarSala((s) => s.fijarEntrada(abierta));
    return { ok: true };
  });
  app.post('/api/control/sala/anadir', async (req, reply) => {
    if (!esObjeto(req.body) || !esEquipo(req.body.equipoId ?? '')) return reply.code(400).send({ ok: false, error: 'Datos no válidos.' });
    const { nombre, equipoId } = req.body as { nombre: unknown; equipoId?: string };
    return responder(reply, juego().cambiarSala((s) => s.anadir(nombre, equipoId)));
  });
  app.post('/api/control/sala/anadir-varios', async (req, reply) => {
    if (!esObjeto(req.body) || !esTexto(req.body.texto, 6000)) return reply.code(400).send({ ok: false, error: 'Escribe al menos un nombre.' });
    const texto = req.body.texto;
    return { ok: true, ...juego().cambiarSala((s) => s.anadirVarios(texto)) };
  });
  app.post('/api/control/sala/liberar', async (req, reply) => {
    if (!esObjeto(req.body) || !esTexto(req.body.jugadorId, 64)) return reply.code(400).send({ ok: false, error: 'Datos no válidos.' });
    const jugadorId = req.body.jugadorId;
    return responder(reply, juego().cambiarSala((s) => s.liberar(jugadorId)) ? { ok: true } : { ok: false, error: 'Esa persona no existe.' });
  });
  app.post('/api/control/sala/deshacer-equipos', async () => {
    juego().cambiarSala((s) => s.deshacerEquipos());
    return { ok: true };
  });
  app.post('/api/control/sala/cambiar', async (req, reply) => {
    if (!esObjeto(req.body) || !esTexto(req.body.jugadorId, 64) || !esEquipo(req.body.equipoId)) {
      return reply.code(400).send({ ok: false, error: 'Datos no válidos.' });
    }
    const { jugadorId, equipoId } = req.body as { jugadorId: string; equipoId: string };
    return responder(reply, juego().cambiarSala((s) => s.cambiarEquipo(jugadorId, equipoId)));
  });
  app.post('/api/control/sala/renombrar', async (req, reply) => {
    if (!esObjeto(req.body) || !esTexto(req.body.jugadorId, 64)) return reply.code(400).send({ ok: false, error: 'Datos no válidos.' });
    const { jugadorId, nombre } = req.body as { jugadorId: string; nombre: unknown };
    return responder(reply, juego().cambiarSala((s) => s.renombrar(jugadorId, nombre)));
  });
  app.post('/api/control/sala/quitar', async (req, reply) => {
    if (!esObjeto(req.body) || !esTexto(req.body.jugadorId, 64)) return reply.code(400).send({ ok: false, error: 'Datos no válidos.' });
    const jugadorId = req.body.jugadorId;
    const quitado = juego().cambiarSala((s) => s.quitar(jugadorId));
    return responder(reply, quitado ? { ok: true } : { ok: false, error: 'Esa persona no existe.' });
  });
  app.post('/api/control/sala/repartir', async (_req, reply) => {
    const { equipos } = juego().partida.estado;
    if (juego().sala.listar().length > equipos.length * MAX_JUGADORES_POR_EQUIPO) {
      return reply.code(409).send({ ok: false, error: `No caben: como máximo ${MAX_JUGADORES_POR_EQUIPO} por equipo. Pon más equipos en Ajustes.` });
    }
    juego().cambiarSala((s) => s.repartirAlAzar(azarConSemilla(Math.floor(Math.random() * 0x1_0000_0000))));
    return { ok: true };
  });

  if (opciones.aplicacion) registrarGestion(app, opciones.aplicacion);

  app.post('/api/control/salir', async () => {
    // Se responde antes de cerrar para que el navegador reciba la confirmación.
    setImmediate(() => opciones.alSalir?.());
    return { ok: true };
  });

  return app;
}

// ---------- Canciones, partida nueva, copias y borrado (necesitan la Aplicación) ----------

/** Cuerpo grande: una lista pegada de 200 canciones ocupa unos 15 KB. */
const LIMITE_IMPORTAR = 512 * 1024;

function registrarGestion(app: FastifyInstance, aplicacion: Aplicacion): void {
  const mala = (reply: FastifyReply) => reply.code(400).send({ ok: false, error: 'Datos no válidos.' });

  app.get('/api/control/canciones', async (req) => {
    const { buscar } = req.query as { buscar?: unknown };
    return { ok: true, total: aplicacion.catalogo.contar(), canciones: aplicacion.catalogo.listar(typeof buscar === 'string' ? buscar.slice(0, 100) : '') };
  });
  app.post('/api/control/canciones/anadir', async (req, reply) => {
    if (!esObjeto(req.body)) return mala(reply);
    return responder(reply, aplicacion.catalogo.anadir(req.body as { titulo: unknown; artista: unknown; anio: unknown; enlace?: unknown }));
  });
  app.post('/api/control/canciones/editar', async (req, reply) => {
    const id = esObjeto(req.body) ? validarIdNumerico(req.body.id) : null;
    if (id === null || !esObjeto(req.body)) return mala(reply);
    return responder(reply, aplicacion.catalogo.editar(id, req.body as { titulo: unknown; artista: unknown; anio: unknown; enlace?: unknown }));
  });
  app.post('/api/control/canciones/activar', async (req, reply) => {
    const id = esObjeto(req.body) ? validarIdNumerico(req.body.id) : null;
    if (id === null || !esObjeto(req.body) || typeof req.body.activa !== 'boolean') return mala(reply);
    return responder(reply, aplicacion.catalogo.activar(id, req.body.activa) ? { ok: true } : { ok: false, error: 'Esa canción no existe.' });
  });
  app.post('/api/control/canciones/borrar', async (req, reply) => {
    const id = esObjeto(req.body) ? validarIdNumerico(req.body.id) : null;
    if (id === null) return mala(reply);
    return responder(reply, aplicacion.catalogo.borrar(id) ? { ok: true } : { ok: false, error: 'Esa canción no existe.' });
  });
  app.post('/api/control/canciones/previsualizar', { bodyLimit: LIMITE_IMPORTAR }, async (req, reply) => {
    if (!esObjeto(req.body) || typeof req.body.texto !== 'string') return mala(reply);
    return { ok: true, ...aplicacion.catalogo.previsualizar(req.body.texto) };
  });
  app.post('/api/control/canciones/importar', { bodyLimit: LIMITE_IMPORTAR }, async (req, reply) => {
    if (!esObjeto(req.body) || typeof req.body.texto !== 'string') return mala(reply);
    return { ok: true, ...aplicacion.catalogo.importar(req.body.texto) };
  });
  app.get('/api/control/canciones/exportar', async (req, reply) => {
    const { formato } = req.query as { formato?: unknown };
    if (formato !== 'csv' && formato !== 'texto') return mala(reply);
    const extension = formato === 'csv' ? 'csv' : 'txt';
    return reply
      .header('content-type', `text/${formato === 'csv' ? 'csv' : 'plain'}; charset=utf-8`)
      .header('content-disposition', `attachment; filename="canciones.${extension}"`)
      .header('x-content-type-options', 'nosniff')
      .send(aplicacion.catalogo.exportar(formato));
  });
  // ---- Música propia ----
  app.get('/api/control/musica', async () => {
    const archivos = listarAudios(aplicacion.rutas.musica);
    return { ok: true, carpeta: aplicacion.rutas.musica, archivos: archivos.length, conAudio: aplicacion.catalogo.listar().filter((c) => c.audio).length };
  });
  app.post('/api/control/musica/sincronizar', async () => {
    const archivos = listarAudios(aplicacion.rutas.musica);
    const { emparejadas, sinEmparejar } = emparejar(archivos, aplicacion.catalogo.listar());
    aplicacion.catalogo.fijarAudios(emparejadas);
    return { ok: true, carpeta: aplicacion.rutas.musica, archivos: archivos.length, emparejadas: emparejadas.size, sinEmparejar };
  });
  /** Audio de una canción. El nombre del archivo sale de la base y se comprueba contra la carpeta. */
  app.get('/api/control/musica/audio', async (req, reply) => {
    const id = validarIdNumerico(Number((req.query as { id?: unknown }).id));
    const nombre = id === null ? null : aplicacion.catalogo.obtener(id)?.audio ?? null;
    const ruta = nombre === null ? null : rutaSegura(aplicacion.rutas.musica, nombre);
    const tipo = nombre === null ? null : tipoDeAudio(nombre);
    if (ruta === null || tipo === null) return reply.code(404).send({ ok: false, error: 'Esa canción no tiene audio propio.' });
    const total = statSync(ruta).size;
    reply.header('accept-ranges', 'bytes').header('content-type', tipo).header('x-content-type-options', 'nosniff');
    const rango = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
    if (rango && (rango[1] !== '' || rango[2] !== '')) {
      const inicio = rango[1] === '' ? Math.max(0, total - Number(rango[2])) : Number(rango[1]);
      const fin = rango[1] === '' || rango[2] === '' ? total - 1 : Math.min(Number(rango[2]), total - 1);
      if (inicio > fin || inicio >= total) return reply.code(416).header('content-range', `bytes */${total}`).send();
      return reply
        .code(206)
        .header('content-range', `bytes ${inicio}-${fin}/${total}`)
        .header('content-length', fin - inicio + 1)
        .send(createReadStream(ruta, { start: inicio, end: fin }));
    }
    return reply.header('content-length', total).send(createReadStream(ruta));
  });

  app.get('/api/control/boda', async () => ({ ok: true, canciones: aplicacion.boda.listar() }));
  app.post('/api/control/boda/apuntar', async (req, reply) => {
    if (!esObjeto(req.body)) return mala(reply);
    return aplicacion.boda.apuntar(req.body.titulo, req.body.artista);
  });
  app.post('/api/control/boda/borrar', async (req, reply) => {
    const id = esObjeto(req.body) ? validarIdNumerico(req.body.id) : null;
    if (id === null) return mala(reply);
    return aplicacion.boda.borrar(id) ? { ok: true } : reply.code(404).send({ ok: false, error: 'Esa canción no está en la lista.' });
  });
  app.get('/api/control/boda/exportar', async (req, reply) => {
    const { formato } = req.query as { formato?: unknown };
    if (formato !== 'csv' && formato !== 'texto') return mala(reply);
    return reply
      .header('content-type', `text/${formato === 'csv' ? 'csv' : 'plain'}; charset=utf-8`)
      .header('content-disposition', `attachment; filename="boda.${formato === 'csv' ? 'csv' : 'txt'}"`)
      .header('x-content-type-options', 'nosniff')
      .send(formato === 'csv' ? aplicacion.boda.exportarCsv() : aplicacion.boda.exportarTexto());
  });
  registrarSpotify(app, aplicacion, () => puertoDe(app));

  app.get('/api/control/partida/info', async () => ({ ok: true, enCurso: aplicacion.partidaEnCurso() }));
  app.post('/api/control/partida/nueva', async (req, reply) => {
    if (!esObjeto(req.body)) return mala(reply);
    const config = validarConfigParcial(req.body.config);
    if (config === null) return mala(reply);
    return responder(reply, await aplicacion.nuevaPartida(req.body.equipos, config));
  });

  app.post('/api/control/partida/equipos', async (req, reply) => {
    if (!esObjeto(req.body)) return mala(reply);
    return responder(reply, await aplicacion.cambiarEquipos(req.body.equipos));
  });

  app.get('/api/control/copias', async () => ({ ok: true, copias: aplicacion.listarCopias() }));
  app.post('/api/control/copias/crear', async () => ({ ok: true, copia: await aplicacion.hacerCopia() }));
  app.post('/api/control/copias/restaurar', async (req, reply) => {
    if (!esObjeto(req.body)) return mala(reply);
    return responder(reply, await aplicacion.restaurar(req.body.nombre));
  });
  /** Borrar es irreversible: hay que escribir la palabra exacta. */
  app.post('/api/control/borrar-todo', async (req, reply) => {
    if (!esObjeto(req.body) || req.body.confirmacion !== 'BORRAR') {
      return reply.code(400).send({ ok: false, error: 'Escribe BORRAR para confirmar.' });
    }
    return responder(reply, await aplicacion.borrarTodo());
  });
}

// ---------- Arranque ----------

async function escucharEnPuertoLibre(app: FastifyInstance, host: string, inicial: number): Promise<number> {
  for (let intento = 0; intento < 20; intento++) {
    const puerto = inicial === 0 ? 0 : inicial + intento;
    try {
      await app.listen({ host, port: puerto });
      return puertoDe(app);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || inicial === 0) throw error;
    }
  }
  throw new Error(`No se encontró un puerto libre a partir del ${inicial}.`);
}

export async function iniciarServidores(entrada: OpcionesServidores): Promise<Servidores> {
  const aplicacion = entrada.aplicacion;
  const obtenerJuego = entrada.obtenerJuego ?? (aplicacion ? () => aplicacion.juego : undefined);
  if (!obtenerJuego) throw new Error('Hace falta `obtenerJuego` o `aplicacion`.');
  const red = entrada.red ?? new Red(entrada.ips ?? direccionesLocales);
  const opciones: OpcionesInternas = { ...entrada, obtenerJuego, red, pantalla: entrada.pantalla ?? new AjustesPantalla(), ...(entrada.carpetaFotos ?? aplicacion?.rutas.fotos ? { carpetaFotos: (entrada.carpetaFotos ?? aplicacion?.rutas.fotos) as string } : {}), ips: entrada.ips ?? (() => red.ips()) };

  const moviles = new Map<WebSocket, string>();
  const pantallas = new Set<WebSocket>();
  const controles = new Set<WebSocket>();

  const appJugadores = await crearAppJugadores(opciones, moviles, pantallas);
  const appControl = await crearAppControl(opciones, pantallas, controles, moviles);

  const difundir = (): void => {
    const juego = opciones.obtenerJuego();
    const pantalla = mensajePantalla(opciones);
    for (const s of pantallas) enviar(s, { tipo: 'estado', datos: pantalla });
    const control = juego.mensajeControl();
    for (const s of controles) enviar(s, { tipo: 'estado', datos: control });
    for (const [socket, id] of moviles) {
      const mensaje = juego.mensajeJugador(id);
      if (mensaje) enviar(socket, { tipo: 'estado', datos: mensaje });
      else socket.close(CIERRE_NO_AUTORIZADO, 'Ya no estás en la partida'); // el DJ lo quitó o soltó su móvil
    }
  };

  let baja = opciones.obtenerJuego().suscribir(difundir);

  const puertoControl = await escucharEnPuertoLibre(appControl, '127.0.0.1', opciones.puertoControl ?? 4100);
  const puertoJugadores = await escucharEnPuertoLibre(
    appJugadores,
    opciones.direccionJugadores ?? '0.0.0.0',
    opciones.puertoJugadores ?? 4000,
  );

  red.fijarPuerto(puertoJugadores);

  const servidores: Servidores = {
    puertoControl,
    puertoJugadores,
    juegoCambiado: () => {
      baja();
      baja = opciones.obtenerJuego().suscribir(difundir);
      for (const socket of moviles.keys()) socket.close(CIERRE_CODIGO_ANTIGUO, 'Partida nueva');
      difundir();
    },
    cerrar: async () => {
      baja();
      // El puerto de los móviles se cierra primero y se cortan sus conexiones abiertas.
      for (const socket of moviles.keys()) socket.terminate();
      await appJugadores.close();
      for (const socket of [...pantallas, ...controles]) socket.terminate();
      await appControl.close();
    },
  };
  if (aplicacion) aplicacion.alCambiarJuego = servidores.juegoCambiado;
  return servidores;
}
