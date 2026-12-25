import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Aplicacion } from '../servidor/aplicacion';
import { iniciarServidores, type Servidores } from '../servidor/app';
import { ClienteSpotify, almacenEnArchivo, type Credenciales, type Red } from '../servidor/spotify/cliente';
import { artistasDe, coincide, elegir, idDePista, plano, tituloBase } from '../servidor/spotify/emparejar';
import { cancionesEnJuego } from '../servidor/spotify/rutas';
import { pedir, sockets } from './clienteRed';

const CSV = readFileSync(new URL('../canciones.csv', import.meta.url), 'utf8');
const ID_APP = '0123456789abcdef0123456789abcdef';

// ---------- Emparejar (puro) ----------

describe('emparejar una canción con su pista', () => {
  it('el título se compara sin tildes ni añadidos de versión', () => {
    expect(tituloBase('Thriller - 2003 Remaster')).toBe('thriller');
    expect(tituloBase('Despacito (feat. Daddy Yankee)')).toBe('despacito');
    expect(tituloBase('¡Qué Calor!')).toBe(plano('que calor'));
  });
  it('los artistas se separan por «y», «&», comas y «feat.», y se conserva el nombre entero', () => {
    expect(artistasDe('J Balvin y Willy William')).toEqual(expect.arrayContaining(['jbalvin', 'willywilliam']));
    expect(artistasDe('Kool & The Gang')).toContain('koolthegang');
  });
  it('coincide con el mismo título y un artista en común; no con otra canción del mismo artista', () => {
    const buscada = { titulo: 'Mi gente', artista: 'J Balvin y Willy William' };
    expect(coincide(buscada, { uri: 'u', titulo: 'Mi Gente', artistas: ['J Balvin', 'Willy William'] })).toBe(true);
    expect(coincide(buscada, { uri: 'u', titulo: 'Ginza', artistas: ['J Balvin'] })).toBe(false);
    expect(coincide(buscada, { uri: 'u', titulo: 'Mi gente', artistas: ['Otro Grupo'] })).toBe(false);
  });
  it('prefiere la original a un directo o un remix, aunque Spotify los dé antes', () => {
    const buscada = { titulo: 'Party Rock Anthem', artista: 'LMFAO' };
    const elegida = elegir(buscada, [
      { uri: 'live', titulo: 'Party Rock Anthem - Live', artistas: ['LMFAO'] },
      { uri: 'remix', titulo: 'Party Rock Anthem (Remix)', artistas: ['LMFAO'] },
      { uri: 'original', titulo: 'Party Rock Anthem', artistas: ['LMFAO', 'Lauren Bennett', 'GoonRock'] },
    ]);
    expect(elegida?.uri).toBe('original');
  });
  it('reconoce versiones con tildes («versión single», «acústico») y títulos con paréntesis de Spotify', () => {
    const elegida = elegir({ titulo: 'Bailando', artista: 'Alaska y los Pegamoides' }, [
      { uri: 'single', titulo: 'Bailando - versión single', artistas: ['Alaska Y Los Pegamoides'] },
      { uri: 'acustico', titulo: 'Bailando (Acústico)', artistas: ['Alaska Y Los Pegamoides'] },
      { uri: 'buena', titulo: 'Bailando', artistas: ['Alaska Y Los Pegamoides'] },
    ]);
    expect(elegida?.uri).toBe('buena');
    expect(coincide(
      { titulo: "(I've Had) The Time of My Life", artista: 'Bill Medley y Jennifer Warnes' },
      { uri: 'u', titulo: '(I\'ve Had) The Time Of My Life - From "Dirty Dancing" Soundtrack', artistas: ['Bill Medley', 'Jennifer Warnes'] },
    )).toBe(true);
  });
  it('casos reales de Spotify: «The», un número tras el artista y «Vol. 52/66»', () => {
    expect(coincide({ titulo: 'I Gotta Feeling', artista: 'The Black Eyed Peas' }, { uri: 'u', titulo: 'I Gotta Feeling', artistas: ['Black Eyed Peas'] })).toBe(true);
    expect(coincide({ titulo: 'La bilirrubina', artista: 'Juan Luis Guerra' }, { uri: 'u', titulo: 'La Bilirrubina', artistas: ['Juan Luis Guerra 4.40'] })).toBe(true);
    expect(coincide(
      { titulo: 'Quevedo: Bzrp Music Sessions, Vol. 52', artista: 'Bizarrap y Quevedo' },
      { uri: 'u', titulo: 'Quevedo: Bzrp Music Sessions, Vol. 52/66', artistas: ['Bizarrap', 'Quevedo'] },
    )).toBe(true);
    // pero no otra sesión ni otro artista que solo empiece igual
    expect(coincide({ titulo: 'Quevedo: Bzrp Music Sessions, Vol. 52', artista: 'Bizarrap' }, { uri: 'u', titulo: 'Shakira: Bzrp Music Sessions, Vol. 53', artistas: ['Bizarrap'] })).toBe(false);
    expect(coincide({ titulo: 'Unity', artista: 'Queen' }, { uri: 'u', titulo: 'U.N.I.T.Y.', artistas: ['Queen Latifah'] })).toBe(false);
    expect(coincide({ titulo: 'Unity', artista: 'Queen' }, { uri: 'u', titulo: 'Unity', artistas: ['Queen Latifah'] })).toBe(false);
  });
  it('si ninguna coincide no elige nada (mejor callar que poner otra canción)', () => {
    expect(elegir({ titulo: 'Salomé', artista: 'Chayanne' }, [{ uri: 'x', titulo: 'Torero', artistas: ['Chayanne'] }])).toBeNull();
  });
  it('saca el id de un enlace o una URI de pista y rechaza lo demás', () => {
    expect(idDePista('https://open.spotify.com/intl-es/track/1KPuohcXPmJYQfdyg9zKmR?si=abc')).toBe('1KPuohcXPmJYQfdyg9zKmR');
    expect(idDePista('spotify:track:1KPuohcXPmJYQfdyg9zKmR')).toBe('1KPuohcXPmJYQfdyg9zKmR');
    expect(idDePista('https://open.spotify.com/album/1KPuohcXPmJYQfdyg9zKmR')).toBeNull();
    expect(idDePista('https://evil.example/track/1KPuohcXPmJYQfdyg9zKmR')).toBeNull();
  });
});

// ---------- Spotify falso ----------

interface PistaFalsa { id: string; name: string; artists: string[] }

/**
 * Imita las cuentas y la API web de Spotify. El catálogo tiene la canción buena de cada título de la lista,
 * un directo de cada una (que no debe elegirse) y, para «Celebration», solo una canción distinta del mismo grupo.
 */
function spotifyFalso(lista: Array<{ titulo: string; artista: string }>) {
  const catalogo: PistaFalsa[] = [];
  const idDe = (t: string) => createHash('md5').update(t).digest('hex').replace(/[^a-z0-9]/g, 'a').slice(0, 22);
  for (const c of lista) {
    if (c.titulo === 'Celebration') {
      catalogo.push({ id: idDe('otra'), name: 'Ladies Night', artists: ['Kool & The Gang'] });
      continue;
    }
    catalogo.push({ id: idDe(`live${c.titulo}${c.artista}`), name: `${c.titulo} - Live`, artists: [c.artista] });
    catalogo.push({ id: idDe(c.titulo + c.artista), name: c.titulo, artists: c.artista.split(/ y | & /) });
  }
  const estado = {
    llamadas: [] as string[],
    tokens: 0,
    retos: new Map<string, string>(),
    permisosDe: new Map<string, string>(),
    /** Permisos del token en uso, como los guarda Spotify. */
    permisos: '',
    dispositivos: [{ id: 'movil', type: 'Smartphone', is_active: false }, { id: 'mac', type: 'Computer', is_active: false }],
    sonando: null as PistaFalsa | null,
    reproduciendo: false,
    volumen: 60,
    puesta: null as { dispositivo: string; uri: string } | null,
    caducarAccess: false,
  };
  const pistaJson = (p: PistaFalsa) => ({ uri: `spotify:track:${p.id}`, name: p.name, artists: p.artists.map((name) => ({ name })) });
  const resp = (status: number, cuerpo?: unknown) => ({
    status,
    headers: { get: () => null },
    text: async () => (cuerpo === undefined ? '' : JSON.stringify(cuerpo)),
  });
  const red: Red = async (url, init) => {
    const u = new URL(url);
    estado.llamadas.push(`${init.method} ${u.pathname}${u.search}`);
    if (u.host === 'accounts.spotify.com') {
      const f = new URLSearchParams(init.body ?? '');
      if (f.get('client_id') !== ID_APP) return resp(400, { error: 'invalid_client' });
      if (f.get('grant_type') === 'authorization_code') {
        const reto = estado.retos.get(f.get('code') ?? '');
        const calculado = createHash('sha256').update(f.get('code_verifier') ?? '').digest('base64url');
        if (!reto || reto !== calculado) return resp(400, { error: 'invalid_grant' });
      } else if (f.get('refresh_token') !== 'refresco') return resp(400, { error: 'invalid_grant' });
      if (f.get('grant_type') === 'authorization_code') estado.permisos = estado.permisosDe.get(f.get('code') ?? '') ?? '';
      estado.tokens++;
      return resp(200, { access_token: `acceso${estado.tokens}`, refresh_token: 'refresco', expires_in: 3600, scope: estado.permisos });
    }
    if (estado.caducarAccess) {
      estado.caducarAccess = false;
      return resp(401, { error: { status: 401, message: 'The access token expired' } });
    }
    const ruta = u.pathname.replace('/v1', '');
    // Como el Spotify real: buscar «en el país de la cuenta» exige user-read-private.
    if (u.searchParams.get('market') === 'from_token' && !estado.permisos.split(' ').includes('user-read-private')) {
      return resp(403, { error: { status: 403, message: 'Insufficient client scope' } });
    }
    if (ruta === '/search') {
      const q = plano(u.searchParams.get('q') ?? '');
      return resp(200, { tracks: { items: catalogo.filter((p) => q.includes(plano(p.name.replace(' - Live', '')))).slice(0, 10).map(pistaJson) } });
    }
    if (ruta.startsWith('/tracks/')) {
      const p = catalogo.find((x) => x.id === ruta.slice(8));
      return p ? resp(200, pistaJson(p)) : resp(404, { error: { status: 404, message: 'Non existing id' } });
    }
    if (ruta === '/me/player/devices') return resp(200, { devices: estado.dispositivos });
    if (ruta === '/me/player/play') {
      const dispositivo = u.searchParams.get('device_id') ?? '';
      const cuerpo = init.body ? (JSON.parse(init.body) as { uris?: string[] }) : {};
      if (cuerpo.uris) {
        const p = catalogo.find((x) => `spotify:track:${x.id}` === cuerpo.uris![0]);
        if (!p) return resp(400, { error: { status: 400, message: 'Invalid track uri' } });
        estado.sonando = p;
        estado.puesta = { dispositivo, uri: cuerpo.uris[0]! };
      }
      estado.reproduciendo = true;
      return resp(204);
    }
    if (ruta === '/me/player/pause') { estado.reproduciendo = false; return resp(204); }
    if (ruta === '/me/player/volume') { estado.volumen = Number(u.searchParams.get('volume_percent')); return resp(204); }
    if (ruta === '/me/player') {
      if (!estado.sonando) return resp(204);
      return resp(200, { is_playing: estado.reproduciendo, item: pistaJson(estado.sonando), device: { name: 'Mac', volume_percent: estado.volumen } });
    }
    return resp(404, { error: { status: 404, message: 'no' } });
  };
  /** Simula que el DJ inicia sesión en la página de Spotify: devuelve el código y el estado de la vuelta. */
  const iniciarSesion = (urlInicio: string) => {
    const u = new URL(urlInicio);
    const code = `codigo${estado.retos.size}`;
    estado.retos.set(code, u.searchParams.get('code_challenge') ?? '');
    estado.permisosDe.set(code, u.searchParams.get('scope') ?? '');
    return { code, state: u.searchParams.get('state') ?? '', redirect: u.searchParams.get('redirect_uri') ?? '' };
  };
  return { red, estado, iniciarSesion, catalogo, uriDe: (titulo: string, artista: string) => `spotify:track:${idDe(titulo + artista)}` };
}

// ---------- Cliente (cuenta y tokens) ----------

describe('ClienteSpotify', () => {
  let raiz: string;
  afterEach(() => rmSync(raiz, { recursive: true, force: true }));
  const montar = () => {
    raiz = mkdtempSync(join(tmpdir(), 'ruleta-spotify-cliente-'));
    const falso = spotifyFalso([{ titulo: 'Hung Up', artista: 'Madonna' }]);
    let reloj = 1_000_000;
    const ruta = join(raiz, 'spotify.json');
    const cliente = new ClienteSpotify(almacenEnArchivo(ruta), falso.red, () => reloj);
    return { cliente, falso, ruta, avanzar: (ms: number) => { reloj += ms; } };
  };

  it('inicia sesión con PKCE y guarda el token en un archivo que solo lee el usuario', async () => {
    const { cliente, falso, ruta } = montar();
    expect(cliente.urlInicio('http://127.0.0.1:4100/spotify/vuelta').ok).toBe(false); // sin Client ID
    expect(cliente.fijarClientId('no-vale').ok).toBe(false);
    expect(cliente.fijarClientId(ID_APP).ok).toBe(true);
    const url = cliente.urlInicio('http://127.0.0.1:4100/spotify/vuelta');
    if (!url.ok) throw new Error(url.error);
    const q = new URL(url.datos).searchParams;
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('scope')).toBe('user-read-playback-state user-modify-playback-state user-read-private');
    const vuelta = falso.iniciarSesion(url.datos);
    expect(await cliente.completarInicio(vuelta.code, 'estado-inventado')).toMatchObject({ ok: false });
    expect(await cliente.completarInicio(vuelta.code, vuelta.state)).toEqual({ ok: true, datos: null });
    expect(cliente.conectado).toBe(true);
    expect(statSync(ruta).mode & 0o777).toBe(0o600);
    // el estado es de un solo uso
    expect((await cliente.completarInicio(vuelta.code, vuelta.state)).ok).toBe(false);
  });

  const conectado = async () => {
    const m = montar();
    m.cliente.fijarClientId(ID_APP);
    const url = m.cliente.urlInicio('http://127.0.0.1:4100/spotify/vuelta');
    if (!url.ok) throw new Error(url.error);
    const v = m.falso.iniciarSesion(url.datos);
    await m.cliente.completarInicio(v.code, v.state);
    return m;
  };

  it('renueva el token cuando caduca, y si Spotify lo rechaza antes de tiempo, renueva y repite', async () => {
    const { cliente, falso, avanzar } = await conectado();
    expect((await cliente.pedir('GET', '/me/player/devices')).ok).toBe(true);
    expect(falso.estado.tokens).toBe(1);
    avanzar(3600_000);
    expect((await cliente.pedir('GET', '/me/player/devices')).ok).toBe(true);
    expect(falso.estado.tokens).toBe(2);
    falso.estado.caducarAccess = true;
    expect((await cliente.pedir('GET', '/me/player/devices')).ok).toBe(true);
    expect(falso.estado.tokens).toBe(3);
  });
  it('si la sesión ya no vale, se desconecta y lo dice', async () => {
    const { cliente, ruta, avanzar } = await conectado();
    const c = JSON.parse(readFileSync(ruta, 'utf8')) as Credenciales;
    almacenEnArchivo(ruta).guardar({ ...c, refreshToken: 'revocado' });
    avanzar(3600_000);
    const r = await cliente.pedir('GET', '/me/player');
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/vuelve a conectar/) });
    expect(cliente.conectado).toBe(false);
    expect(cliente.clientId).toBe(ID_APP); // el Client ID se queda
  });
  it('una sesión sin el permiso de buscar por país pide volver a conectar', async () => {
    const { cliente, falso, ruta } = await conectado();
    expect(cliente.faltanPermisos).toBe(false);
    // Una sesión de la versión anterior: sin «permisos» guardados y con un token al que Spotify no dio user-read-private.
    const c = JSON.parse(readFileSync(ruta, 'utf8')) as Credenciales;
    delete c.permisos;
    almacenEnArchivo(ruta).guardar(c);
    falso.estado.permisos = 'user-read-playback-state user-modify-playback-state';
    expect(cliente.faltanPermisos).toBe(true);
    const r = await cliente.pedir('GET', '/search?q=x&type=track&market=from_token');
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/Volver a conectar/) });
  });
  it('sin internet da un mensaje claro', async () => {
    raiz = mkdtempSync(join(tmpdir(), 'ruleta-spotify-cliente-'));
    almacenEnArchivo(join(raiz, 's.json')).guardar({ clientId: ID_APP, refreshToken: 'r', accessToken: 'a', caduca: Date.now() + 3600_000 });
    const cliente = new ClienteSpotify(almacenEnArchivo(join(raiz, 's.json')), async () => { throw new Error('ENOTFOUND'); });
    expect(await cliente.pedir('GET', '/me/player')).toMatchObject({ ok: false, error: expect.stringMatching(/internet/) });
  });
});

// ---------- Todo junto: el servidor y la partida ----------

// Cada montaje comprueba las 327 canciones de la lista contra el Spotify falso: con la batería entera en paralelo tarda.
describe('Spotify en la partida', { timeout: 30_000 }, () => {
  let raiz: string;
  let app: Aplicacion;
  let srv: Servidores;
  let falso: ReturnType<typeof spotifyFalso>;
  afterEach(async () => {
    for (const s of sockets.splice(0)) s.terminate();
    await srv.cerrar();
    app.cerrar();
    rmSync(raiz, { recursive: true, force: true });
  });

  const montar = async (conectar = true) => {
    raiz = mkdtempSync(join(tmpdir(), 'ruleta-spotify-'));
    const lista = CSV.split('\n').slice(1).filter(Boolean).map((l) => {
      const [titulo = '', artista = ''] = l.split(';').map((x) => x.trim());
      return { titulo, artista };
    });
    falso = spotifyFalso(lista);
    app = Aplicacion.abrir(raiz, { csvInicial: CSV, redSpotify: falso.red });
    srv = await iniciarServidores({
      aplicacion: app, ips: () => ['127.0.0.1'], puertoControl: 0, puertoJugadores: 0, direccionJugadores: '127.0.0.1',
      limites: { entradas: [1000, 1000], mensajes: [1000, 1000] }, spotifyAutomatico: true,
    });
    if (!conectar) return;
    expect((await C('POST', '/api/control/spotify/cuenta', { clientId: ID_APP })).cuerpo.ok).toBe(true);
    const ida = await fetch(`http://127.0.0.1:${srv.puertoControl}/spotify/conectar`, { redirect: 'manual' });
    expect(ida.status).toBe(302);
    const vuelta = falso.iniciarSesion(ida.headers.get('location')!);
    expect(vuelta.redirect).toBe(`http://127.0.0.1:${srv.puertoControl}/spotify/vuelta`);
    const r = await fetch(`http://127.0.0.1:${srv.puertoControl}/spotify/vuelta?code=${vuelta.code}&state=${vuelta.state}`);
    expect(await r.text()).toContain('Spotify conectado');
    await esperarComprobacion();
  };
  const C = (m: 'GET' | 'POST', ruta: string, cuerpo?: unknown) => pedir(srv.puertoControl, m, ruta, cuerpo);
  let n = 0;
  const accion = (a: Record<string, unknown>) => C('POST', '/api/control/accion', { id: `s${++n}`, accion: a });
  const esperarComprobacion = async () => {
    for (let i = 0; i < 200 && app.spotify.comprobando === null && falso.estado.llamadas.filter((l) => l.includes('/search')).length === 0; i++) await new Promise((r) => setTimeout(r, 5));
    while (app.spotify.comprobando) await new Promise((r) => setTimeout(r, 10));
  };
  /** La pista que DEBE sonar: la de la canción que enseña el Control (sin pasar por el servicio). */
  const uriEsperada = () => {
    const c = cancionesEnJuego(app)[0]!;
    return falso.uriDe(c.titulo, c.artista);
  };
  /** Gira hasta que salga una prueba de canción única con una canción que Spotify tenga. */
  const girarHastaCancionUnica = async () => {
    for (let i = 0; i < 40; i++) {
      await accion({ tipo: 'girar' });
      const e = app.juego.partida.estado;
      if (e.prueba !== 'cronologia' && e.cancionActual && e.cancionActual.titulo !== 'Celebration') return;
      await accion({ tipo: 'cambiarCancion' });
      const e2 = app.juego.partida.estado;
      if (e2.prueba !== 'cronologia' && e2.cancionActual?.titulo !== 'Celebration') return;
      await C('POST', '/api/control/deshacer', { id: `d${++n}` });
      await C('POST', '/api/control/deshacer', { id: `d${++n}` });
    }
    throw new Error('No salió una prueba de canción única');
  };

  it('al conectar comprueba la lista: cada canción con su pista exacta, sin elegir directos', async () => {
    await montar();
    const r = await C('GET', '/api/control/spotify/pistas');
    const filas = r.cuerpo.canciones as Array<{ titulo: string; artista: string; pista: { estado: string; uri: string | null; titulo: string } }>;
    expect(filas.length).toBeGreaterThan(100);
    for (const f of filas) {
      if (f.titulo === 'Celebration') expect(f.pista.estado).toBe('no-encontrada');
      else expect(f.pista, f.titulo).toMatchObject({ estado: 'ok', uri: falso.uriDe(f.titulo, f.artista) });
    }
  });

  it('«Poner la canción y empezar» pone en el Mac justo la canción que enseña el Control', async () => {
    await montar();
    await accion({ tipo: 'empezar' });
    await girarHastaCancionUnica();
    expect(falso.estado.puesta).toBeNull(); // girar no pone música
    await accion({ tipo: 'empezarPrueba' });
    expect(falso.estado.puesta).toEqual({ dispositivo: 'mac', uri: uriEsperada() });
    const e = await C('GET', '/api/control/spotify/estado');
    expect(e.cuerpo).toMatchObject({ sonando: true, uri: uriEsperada(), deLaPrueba: cancionesEnJuego(app)[0]!.id });
  });

  it('«Cambiar canción» durante la prueba pone la nueva, y el estado sigue cuadrando', async () => {
    await montar();
    await accion({ tipo: 'empezar' });
    await girarHastaCancionUnica();
    await accion({ tipo: 'empezarPrueba' });
    for (let i = 0; i < 5; i++) {
      await accion({ tipo: 'cambiarCancion' });
      const c = cancionesEnJuego(app)[0]!;
      const e = await C('GET', '/api/control/spotify/estado');
      if (c.titulo === 'Celebration') {
        expect(e.cuerpo.deLaPrueba).toBeNull(); // no la tiene: no se finge, el Control lo marca
        continue;
      }
      expect(falso.estado.puesta?.uri).toBe(uriEsperada());
      expect(e.cuerpo.deLaPrueba).toBe(c.id);
    }
  });

  it('si suena otra cosa, el estado dice que no es la de la prueba', async () => {
    await montar();
    await accion({ tipo: 'empezar' });
    await girarHastaCancionUnica();
    await accion({ tipo: 'empezarPrueba' });
    falso.estado.sonando = falso.catalogo.find((p) => p.name === 'Ladies Night')!;
    const e = await C('GET', '/api/control/spotify/estado');
    expect(e.cuerpo).toMatchObject({ titulo: 'Ladies Night', deLaPrueba: null });
  });

  it('una canción que no está en Spotify no suena (ni otra en su lugar) hasta que el DJ elige la pista', async () => {
    await montar();
    const celebration = app.catalogo.listar('Celebration').find((c) => c.titulo === 'Celebration')!;
    const r = await C('POST', '/api/control/spotify', { orden: 'poner', id: celebration.id });
    expect(r.estado).toBe(502);
    expect(r.cuerpo.error).toMatch(/Ajustes › Spotify/);
    expect(falso.estado.puesta).toBeNull();
    const ladies = falso.catalogo.find((p) => p.name === 'Ladies Night')!;
    const fijada = await C('POST', '/api/control/spotify/enlace', { id: celebration.id, enlace: `https://open.spotify.com/track/${ladies.id}?si=x` });
    expect(fijada.cuerpo.pista).toMatchObject({ estado: 'manual', titulo: 'Ladies Night' });
    expect((await C('POST', '/api/control/spotify', { orden: 'poner', id: celebration.id })).cuerpo.ok).toBe(true);
    expect(falso.estado.puesta?.uri).toBe(`spotify:track:${ladies.id}`);
  });

  it('si la canción se edita, su pista se vuelve a buscar', async () => {
    await montar();
    const c = app.catalogo.listar('Hung Up')[0]!;
    expect(app.spotify.guardada(c)?.estado).toBe('ok');
    expect(app.catalogo.editar(c.id, { titulo: 'Hung Up', artista: 'Madonna & Otra', anio: 2005 }).ok).toBe(true);
    const editada = app.catalogo.obtener(c.id)!;
    expect(app.spotify.guardada(editada)).toBeNull();
    expect((await app.spotify.emparejar(editada)).ok).toBe(true);
    expect(app.spotify.guardada(editada)).toMatchObject({ estado: 'ok', uri: falso.uriDe('Hung Up', 'Madonna') });
  });

  it('el enlace de la lista se usa solo si es de esa canción', async () => {
    await montar(false);
    const otra = falso.catalogo.find((p) => p.name === 'Ladies Night')!;
    const c = app.catalogo.listar('Hung Up')[0]!;
    app.catalogo.editar(c.id, { titulo: c.titulo, artista: c.artista, anio: c.anio, enlace: `https://open.spotify.com/track/${otra.id}` });
    // conectar sin la comprobación automática todavía
    expect((await C('POST', '/api/control/spotify/cuenta', { clientId: ID_APP })).cuerpo.ok).toBe(true);
    const ida = await fetch(`http://127.0.0.1:${srv.puertoControl}/spotify/conectar`, { redirect: 'manual' });
    const v = falso.iniciarSesion(ida.headers.get('location')!);
    await fetch(`http://127.0.0.1:${srv.puertoControl}/spotify/vuelta?code=${v.code}&state=${v.state}`);
    await esperarComprobacion();
    expect(app.spotify.guardada(app.catalogo.obtener(c.id)!)).toMatchObject({ estado: 'ok', uri: falso.uriDe(c.titulo, c.artista) });
  });

  it('si la comprobación de la lista se para, Ajustes dice por qué', async () => {
    await montar();
    falso.estado.permisos = 'user-read-playback-state'; // Spotify deja de dar el permiso de buscar por país
    expect((await C('POST', '/api/control/spotify/comprobar', { forzar: true })).cuerpo.ok).toBe(true);
    await esperarComprobacion();
    const cuenta = (await C('GET', '/api/control/spotify/cuenta')).cuerpo;
    expect(cuenta.ultimoError).toMatch(/Volver a conectar/);
  });

  it('sin conectar no toca la red y el mando lo dice', async () => {
    await montar(false);
    await accion({ tipo: 'empezar' });
    await accion({ tipo: 'girar' });
    await accion({ tipo: 'empezarPrueba' });
    expect(falso.estado.llamadas).toEqual([]);
    expect((await C('GET', '/api/control/spotify/estado')).cuerpo).toEqual({ ok: true, conectado: false });
  });

  it('la conexión solo existe en el puerto del Control, no en el de los móviles', async () => {
    await montar(false);
    expect((await pedir(srv.puertoJugadores, 'GET', '/api/control/spotify/cuenta')).estado).toBe(404);
    expect((await pedir(srv.puertoJugadores, 'GET', '/spotify/conectar')).estado).toBe(404);
  });
});
