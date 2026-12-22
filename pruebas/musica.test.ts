import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { iniciarServidores, type Servidores } from '../servidor/app';
import { Aplicacion } from '../servidor/aplicacion';
import { clavesDeArchivo, emparejar, listarAudios, rutaSegura } from '../servidor/musica';
import { claveDe } from '../servidor/catalogo';
import { pedir } from './clienteRed';

const CSV = readFileSync(new URL('../canciones.csv', import.meta.url), 'utf8');

describe('emparejado por nombre de archivo', () => {
  const canciones = [
    { id: 1, titulo: 'Bohemian Rhapsody', artista: 'Queen' },
    { id: 2, titulo: 'Mi gran noche', artista: 'Raphael' },
    { id: 3, titulo: 'Un-Break My Heart', artista: 'Toni Braxton' },
  ];
  it('acepta Artista - Título y Título - Artista, sin tildes ni mayúsculas', () => {
    const r = emparejar(['Queen - Bohemian Rhapsody.mp3', 'MI GRAN NOCHE - raphael.m4a'], canciones);
    expect([...r.emparejadas]).toEqual([[1, 'Queen - Bohemian Rhapsody.mp3'], [2, 'MI GRAN NOCHE - raphael.m4a']]);
    expect(r.sinEmparejar).toEqual([]);
  });
  it('un título con guion en el nombre se empareja', () => {
    expect(clavesDeArchivo('Toni Braxton - Un - Break My Heart.mp3')).toContain(claveDe('Un - Break My Heart', 'Toni Braxton'));
    expect(emparejar(['Toni Braxton - Un-Break My Heart.mp3'], canciones).emparejadas.get(3)).toBeDefined();
  });
  it('lo que no coincide, o el segundo archivo de la misma canción, queda sin emparejar', () => {
    const r = emparejar(['Queen - Bohemian Rhapsody.mp3', 'Queen - Bohemian Rhapsody (copia).mp3', 'otra cosa.mp3'], canciones);
    expect(r.emparejadas.size).toBe(1);
    expect(r.sinEmparejar).toEqual(['Queen - Bohemian Rhapsody (copia).mp3', 'otra cosa.mp3']);
  });
});

describe('carpeta de música y servido de audio', () => {
  let raiz: string;
  let app: Aplicacion;
  let srv: Servidores;
  beforeEach(async () => {
    raiz = mkdtempSync(join(tmpdir(), 'ruleta-musica-'));
    app = Aplicacion.abrir(raiz, { csvInicial: CSV });
    app.catalogo.anadir({ titulo: 'Bohemian Rhapsody', artista: 'Queen', anio: 1975 }); // no está en la lista inicial
    srv = await iniciarServidores({ aplicacion: app, ips: () => ['127.0.0.1'], puertoControl: 0, puertoJugadores: 0, direccionJugadores: '127.0.0.1' });
  });
  afterEach(async () => {
    await srv.cerrar();
    app.cerrar();
    rmSync(raiz, { recursive: true, force: true });
  });

  it('solo lista audios del nivel superior y sin ocultos', () => {
    const m = app.rutas.musica;
    writeFileSync(join(m, 'a.mp3'), 'x');
    writeFileSync(join(m, '.oculto.mp3'), 'x');
    writeFileSync(join(m, 'nota.txt'), 'x');
    mkdirSync(join(m, 'sub.mp3'));
    expect(listarAudios(m)).toEqual(['a.mp3']);
  });
  it('rutaSegura rechaza cualquier nombre que no esté en la carpeta', () => {
    const m = app.rutas.musica;
    writeFileSync(join(m, 'a.mp3'), 'x');
    expect(rutaSegura(m, 'a.mp3')).toBe(join(m, 'a.mp3'));
    for (const malo of ['../a.mp3', '/etc/passwd', 'a.mp3/../a.mp3', 'b.mp3', 5, null]) expect(rutaSegura(m, malo)).toBeNull();
  });
  it('sincroniza, sirve el audio con rangos y lo retira si el archivo desaparece', async () => {
    const m = app.rutas.musica;
    writeFileSync(join(m, 'Queen - Bohemian Rhapsody.mp3'), '0123456789');
    const sync = await pedir(srv.puertoControl, 'POST', '/api/control/musica/sincronizar', {});
    expect(sync.cuerpo).toMatchObject({ ok: true, archivos: 1, emparejadas: 1, sinEmparejar: [] });
    const id = app.catalogo.listar('Bohemian')[0]!.id;
    expect(app.catalogo.obtener(id)?.audio).toBe('Queen - Bohemian Rhapsody.mp3');
    // La canción con audio pasa a contar como preferida.
    expect(app.catalogo.paraPartida().find((c) => c.id === `c${id}`)?.preferida).toBe(true);

    const url = `http://127.0.0.1:${srv.puertoControl}/api/control/musica/audio?id=${id}`;
    const entero = await fetch(url);
    expect(entero.status).toBe(200);
    expect(entero.headers.get('content-type')).toBe('audio/mpeg');
    expect(await entero.text()).toBe('0123456789');
    const parte = await fetch(url, { headers: { range: 'bytes=2-4' } });
    expect(parte.status).toBe(206);
    expect(parte.headers.get('content-range')).toBe('bytes 2-4/10');
    expect(await parte.text()).toBe('234');
    expect((await fetch(url, { headers: { range: 'bytes=50-60' } })).status).toBe(416);
    expect((await fetch(`http://127.0.0.1:${srv.puertoControl}/api/control/musica/audio?id=99999`)).status).toBe(404);

    rmSync(join(m, 'Queen - Bohemian Rhapsody.mp3'));
    await pedir(srv.puertoControl, 'POST', '/api/control/musica/sincronizar', {});
    expect(app.catalogo.obtener(id)?.audio).toBeNull();
    expect((await fetch(url)).status).toBe(404);
  });
  it('no existe en el puerto de los móviles', async () => {
    expect((await pedir(srv.puertoJugadores, 'POST', '/api/control/musica/sincronizar', {})).estado).toBe(404);
    expect((await pedir(srv.puertoJugadores, 'GET', '/api/control/musica/audio?id=1')).estado).toBe(404);
  });
});
