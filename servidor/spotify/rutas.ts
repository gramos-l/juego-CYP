/**
 * Rutas de Spotify del Control (solo en 127.0.0.1): conectar la cuenta, mando y emparejado de canciones.
 * El navegador nunca manda una pista ni una URL de Spotify: solo el id de una canción de la lista.
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { Accion } from '../../juego';
import type { Aplicacion } from '../aplicacion';
import type { CancionGuardada } from '../catalogoBd';
import { esObjeto, esTexto, validarIdNumerico } from '../entradas';
import { CLIENT_ID_VALIDO, PERMISOS } from './cliente';
import type { Pista } from './servicio';

/** Las canciones de la prueba en curso: la canción única, o las tres de Cronología en el orden de la tele. */
export function cancionesEnJuego(aplicacion: Aplicacion): CancionGuardada[] {
  const e = aplicacion.juego.partida.estado;
  const ids = e.prueba === 'cronologia' ? e.trio.map((c) => c.id) : e.cancionActual ? [e.cancionActual.id] : [];
  return ids.flatMap((id) => {
    const c = aplicacion.catalogo.obtener(Number(id.replace(/^c/, '')));
    return c ? [c] : [];
  });
}

/**
 * Tras una acción del DJ. Al empezar la prueba suena su canción (en Cronología, la primera); al cambiar de canción
 * con la prueba en marcha, suena la nueva. En lo demás solo se prepara la pista, para que el Control la enseñe
 * antes de que suene. Devuelve un aviso si Spotify falló (la acción del juego vale igual).
 */
export async function trasAccion(aplicacion: Aplicacion, accion: Accion): Promise<string | null> {
  if (!aplicacion.spotify.cliente.conectado) return null;
  const canciones = cancionesEnJuego(aplicacion);
  const fase = aplicacion.juego.partida.estado.fase;
  const sonar = accion.tipo === 'empezarPrueba' || (accion.tipo === 'cambiarCancion' && fase === 'PRUEBA');
  if (sonar && canciones[0]) {
    const r = await aplicacion.spotify.poner(canciones[0]);
    return r.ok ? null : `Spotify: ${r.error}`;
  }
  for (const c of canciones) void aplicacion.spotify.emparejar(c).catch(() => undefined);
  return null;
}

const PAGINA = (titulo: string, texto: string) =>
  `<!doctype html><meta charset="utf-8"><title>${titulo}</title><body style="font:20px system-ui;padding:2rem;max-width:40rem">` +
  `<h1>${titulo}</h1><p>${texto}</p><p><a href="/">Volver al Control</a></p>`;

const escapar = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function registrarSpotify(app: FastifyInstance, aplicacion: Aplicacion, puerto: () => number): void {
  const spotify = aplicacion.spotify;
  const mala = (reply: FastifyReply, error = 'Datos no válidos.') => reply.code(400).send({ ok: false, error });
  /** Spotify solo acepta 127.0.0.1 (no «localhost») y la dirección tiene que ser idéntica a la registrada en su panel. */
  const redireccion = () => `http://127.0.0.1:${puerto()}/spotify/vuelta`;
  const cancionDe = (id: unknown) => {
    const n = validarIdNumerico(id);
    return n === null ? null : aplicacion.catalogo.obtener(n);
  };
  const conPista = (c: CancionGuardada) => ({ id: c.id, titulo: c.titulo, artista: c.artista, pista: spotify.guardada(c) });

  // ---------- Cuenta ----------

  app.get('/api/control/spotify/cuenta', async () => ({
    ok: true,
    clientId: spotify.cliente.clientId,
    conectado: spotify.cliente.conectado,
    faltanPermisos: spotify.cliente.faltanPermisos,
    ultimoError: spotify.ultimoError,
    redireccion: redireccion(),
    permisos: PERMISOS,
    comprobando: spotify.comprobando,
  }));
  app.post('/api/control/spotify/cuenta', async (req, reply) => {
    const id = esObjeto(req.body) && typeof req.body.clientId === 'string' ? req.body.clientId.trim() : '';
    if (!CLIENT_ID_VALIDO.test(id)) return mala(reply, 'El Client ID son 32 letras y números (cópialo del panel de Spotify).');
    const r = spotify.cliente.fijarClientId(id);
    return r.ok ? { ok: true } : mala(reply, r.error);
  });
  app.post('/api/control/spotify/desconectar', async () => {
    spotify.cliente.desconectar();
    return { ok: true };
  });
  /** Abre la página de Spotify para iniciar sesión. Es un enlace normal: no lleva datos del navegador. */
  app.get('/spotify/conectar', async (_req, reply) => {
    const r = spotify.cliente.urlInicio(redireccion());
    if (!r.ok) return reply.type('text/html; charset=utf-8').send(PAGINA('Falta un paso', escapar(r.error)));
    return reply.redirect(r.datos);
  });
  app.get('/spotify/vuelta', async (req, reply) => {
    const q = req.query as { code?: unknown; state?: unknown; error?: unknown };
    reply.type('text/html; charset=utf-8').header('cache-control', 'no-store');
    if (typeof q.error === 'string') {
      const texto = q.error === 'access_denied' ? 'Has cancelado el permiso. Puedes volver a intentarlo desde Ajustes.' : `Spotify dijo: ${escapar(q.error)}`;
      return reply.send(PAGINA('Spotify no se ha conectado', texto));
    }
    if (!esTexto(q.code, 2048) || !esTexto(q.state, 128)) return reply.code(400).send(PAGINA('Spotify no se ha conectado', 'Faltan datos en la respuesta de Spotify.'));
    const r = await spotify.cliente.completarInicio(q.code, q.state);
    if (!r.ok) return reply.send(PAGINA('Spotify no se ha conectado', escapar(r.error)));
    void spotify.emparejarTodas(aplicacion.catalogo.listar().filter((c) => c.activa)).catch(() => undefined);
    return reply.send(PAGINA('Spotify conectado', 'Ya puedes cerrar esta pestaña. El juego está comprobando en segundo plano cada canción de la lista en Spotify.'));
  });

  // ---------- Canciones ----------

  /** Todas las canciones activas con su pista de Spotify (o null si aún no se ha comprobado). */
  app.get('/api/control/spotify/pistas', async () => ({
    ok: true,
    comprobando: spotify.comprobando,
    canciones: aplicacion.catalogo.listar().filter((c) => c.activa).map(conPista),
  }));
  /** Comprueba en segundo plano las que faltan (o todas otra vez con `forzar`). El progreso sale en /cuenta. */
  app.post('/api/control/spotify/comprobar', async (req, reply) => {
    if (!spotify.cliente.conectado) return mala(reply, 'Spotify no está conectado.');
    if (spotify.comprobando) return mala(reply, 'Ya se están comprobando las canciones.');
    const forzar = esObjeto(req.body) && req.body.forzar === true;
    void spotify.emparejarTodas(aplicacion.catalogo.listar().filter((c) => c.activa), forzar).catch(() => undefined);
    return { ok: true };
  });
  app.post('/api/control/spotify/enlace', async (req, reply) => {
    if (!esObjeto(req.body) || !esTexto(req.body.enlace, 300)) return mala(reply);
    const c = cancionDe(req.body.id);
    if (!c) return reply.code(404).send({ ok: false, error: 'Esa canción no existe.' });
    const r = await spotify.fijarAMano(c, req.body.enlace);
    return r.ok ? { ok: true, pista: r.datos } : mala(reply, r.error);
  });

  // ---------- Mando ----------

  app.post('/api/control/spotify', async (req, reply) => {
    const b = req.body;
    if (!esObjeto(b)) return mala(reply);
    let r;
    if (b.orden === 'poner') {
      const c = cancionDe(b.id);
      if (!c) return reply.code(404).send({ ok: false, error: 'Esa canción no existe.' });
      r = await spotify.poner(c);
    } else if (b.orden === 'pausar') r = await spotify.pausar();
    else if (b.orden === 'reanudar') r = await spotify.reanudar();
    else if (b.orden === 'volumen' && typeof b.volumen === 'number') r = await spotify.volumen(b.volumen);
    else return mala(reply);
    return r.ok ? { ok: true } : reply.code(502).send({ ok: false, error: r.error });
  });

  /**
   * Qué suena y si es la canción de la prueba. `esperadas` son las pistas de las canciones en juego (sin red:
   * si aún no se han emparejado, se piden en segundo plano y llegan en la siguiente consulta).
   */
  app.get('/api/control/spotify/estado', async (_req, reply) => {
    if (!spotify.cliente.conectado) return { ok: true, conectado: false };
    const canciones = cancionesEnJuego(aplicacion);
    const esperadas: Array<{ cancionId: number; pista: Pista | null }> = canciones.map((c) => {
      const pista = spotify.guardada(c);
      if (!pista) void spotify.emparejar(c).catch(() => undefined);
      return { cancionId: c.id, pista };
    });
    const r = await spotify.reproduccion();
    if (!r.ok) return reply.code(502).send({ ok: false, conectado: true, error: r.error, esperadas });
    const suena = r.datos.uri;
    const deLaPrueba = esperadas.find((e) => e.pista?.uri && e.pista.uri === suena)?.cancionId ?? null;
    return { ok: true, conectado: true, ...r.datos, esperadas, deLaPrueba };
  });
}
