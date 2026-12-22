import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { CONFIG_POR_DEFECTO, azarConSemilla, crearPartida, type Cancion } from '../juego';
import { abrirBd } from '../servidor/bd';
import { Catalogo } from '../servidor/catalogoBd';
import { configCon, equipos, ok } from './ayudas';

const CSV = readFileSync(new URL('../canciones.csv', import.meta.url), 'utf8');
let db: DatabaseSync;
let cat: Catalogo;

beforeEach(() => {
  db = abrirBd(':memory:');
  cat = new Catalogo(db);
});
afterEach(() => db.close());

describe('lista inicial', () => {
  it('se carga una sola vez', () => {
    expect(cat.sembrarSiVacio(CSV)).toBe(206);
    expect(cat.sembrarSiVacio(CSV)).toBe(0);
    expect(cat.contar()).toBe(206);
  });
  it('no siembra si ya hay canciones propias', () => {
    cat.anadir({ titulo: 'Mía', artista: 'Yo', anio: 2000 });
    expect(cat.sembrarSiVacio(CSV)).toBe(0);
    expect(cat.contar()).toBe(1);
  });
});

describe('buscar', () => {
  beforeEach(() => void cat.sembrarSiVacio(CSV));
  it('ignora tildes, mayúsculas y signos', () => {
    expect(cat.listar('DEJAME').map((c) => c.titulo)).toContain('Déjame');
    expect(cat.listar('hijo de la luna')).toHaveLength(1);
  });
  it('busca por artista y por año', () => {
    expect(cat.listar('mecano').length).toBeGreaterThanOrEqual(4);
    expect(cat.listar('2025').map((c) => c.titulo)).toEqual(['DtMF']);
  });
  it('sin resultados devuelve una lista vacía', () => {
    expect(cat.listar('zzzzzz')).toEqual([]);
  });
  it('sin búsqueda ordena por año', () => {
    const anios = cat.listar().map((c) => c.anio);
    expect(anios).toEqual([...anios].sort((a, b) => a - b));
  });
});

describe('alta, edición y borrado', () => {
  it('añade y rechaza duplicados sin tener en cuenta tildes ni mayúsculas', () => {
    expect(cat.anadir({ titulo: 'Ojos Así', artista: 'Shakira', anio: 2001 }).ok).toBe(true);
    const otra = cat.anadir({ titulo: 'ojos asi!', artista: 'SHAKIRA', anio: 2001 });
    expect(!otra.ok && otra.error).toMatch(/ya está/);
    expect(cat.contar()).toBe(1);
  });
  it('valida los campos', () => {
    for (const mala of [
      { titulo: '', artista: 'A', anio: 2000 }, { titulo: 'T', artista: '  ', anio: 2000 }, { titulo: 'T', artista: 'A', anio: 1800 },
      { titulo: 'T', artista: 'A', anio: 'mil' }, { titulo: 'T', artista: 'A', anio: 1999.5 }, { titulo: 5, artista: 'A', anio: 2000 },
      { titulo: 'T', artista: 'A', anio: 2000, enlace: 'javascript:alert(1)' }, { titulo: '!!!', artista: 'A', anio: 2000 },
    ]) {
      expect(cat.anadir(mala).ok, JSON.stringify(mala)).toBe(false);
    }
    expect(cat.contar()).toBe(0);
  });
  it('acepta el año como texto de 4 cifras (viene de un formulario)', () => {
    const r = cat.anadir({ titulo: 'T', artista: 'A', anio: '1999' });
    expect(r.ok && r.cancion.anio).toBe(1999);
  });
  it('edita y evita chocar con otra canción', () => {
    const a = cat.anadir({ titulo: 'Uno', artista: 'X', anio: 2000 });
    const b = cat.anadir({ titulo: 'Dos', artista: 'X', anio: 2001 });
    if (!a.ok || !b.ok) throw new Error('alta');
    expect(cat.editar(b.cancion.id, { titulo: 'Dos bis', artista: 'X', anio: 2002 }).ok).toBe(true);
    expect(cat.obtener(b.cancion.id)).toMatchObject({ titulo: 'Dos bis', anio: 2002 });
    expect(cat.editar(b.cancion.id, { titulo: 'uno', artista: 'x', anio: 2002 }).ok).toBe(false);
    expect(cat.editar(a.cancion.id, { titulo: 'Uno', artista: 'X', anio: 2005 }).ok).toBe(true); // se puede guardar sin cambiar el nombre
    expect(cat.editar(999, { titulo: 'T', artista: 'A', anio: 2000 }).ok).toBe(false);
  });
  it('desactiva y borra', () => {
    const a = cat.anadir({ titulo: 'Uno', artista: 'X', anio: 2000 });
    if (!a.ok) throw new Error('alta');
    expect(cat.activar(a.cancion.id, false)).toBe(true);
    expect(cat.obtener(a.cancion.id)!.activa).toBe(false);
    expect(cat.borrar(a.cancion.id)).toBe(true);
    expect(cat.borrar(a.cancion.id)).toBe(false);
    expect(cat.activar(a.cancion.id, true)).toBe(false);
  });
  it('guarda texto con HTML tal cual (se escapa al mostrarlo)', () => {
    const r = cat.anadir({ titulo: '<script>alert(1)</script>', artista: 'A', anio: 2000 });
    expect(r.ok && r.cancion.titulo).toBe('<script>alert(1)</script>');
  });
  it('un nombre con comillas o SQL no rompe nada', () => {
    expect(cat.anadir({ titulo: "Robert'); DROP TABLE canciones;--", artista: 'A', anio: 2000 }).ok).toBe(true);
    expect(cat.contar()).toBe(1);
  });
});

describe('importar', () => {
  it('previsualiza sin guardar y luego importa lo bueno', () => {
    cat.anadir({ titulo: 'Hung Up', artista: 'Madonna', anio: 2005 });
    const texto = ['hung up; MADONNA; 2005', 'Nueva; Alguien; 2010', 'Nueva; alguien; 2010', 'Mala; Alguien; mil'].join('\n');
    const vista = cat.previsualizar(texto);
    expect(vista.nuevas.map((n) => n.titulo)).toEqual(['Nueva']);
    expect(vista.duplicadas.map((d) => d.motivo)).toEqual(['ya-existe', 'repetida-en-la-entrada']);
    expect(vista.errores.map((e) => e.linea)).toEqual([4]);
    expect(cat.contar()).toBe(1); // la vista previa no guarda

    expect(cat.importar(texto)).toMatchObject({ anadidas: 1, duplicadas: 2 });
    expect(cat.contar()).toBe(2);
  });
  it('importar dos veces lo mismo no duplica', () => {
    cat.importar('A; B; 2000\nC; D; 2001');
    expect(cat.importar('A; B; 2000\nC; D; 2001').anadidas).toBe(0);
    expect(cat.contar()).toBe(2);
  });
  it('exporta y reimporta en otra base sin perder nada', () => {
    cat.sembrarSiVacio(CSV);
    const otra = new Catalogo(abrirBd(':memory:'));
    expect(otra.importar(cat.exportar('csv')).anadidas).toBe(206);
    expect(otra.listar().map((c) => [c.titulo, c.artista, c.anio, c.enlace])).toEqual(cat.listar().map((c) => [c.titulo, c.artista, c.anio, c.enlace]));
    expect(cat.exportar('texto').split('\n')).toHaveLength(207);
  });
});

describe('para la partida', () => {
  it('solo salen las activas, con id propio y marcadas las preferidas', () => {
    cat.sembrarSiVacio(CSV);
    const hung = cat.listar('Another One Bites')[0]!;
    cat.activar(hung.id, false);
    const lista = cat.paraPartida();
    expect(lista).toHaveLength(205);
    expect(lista.find((c) => c.id === `c${hung.id}`)).toBeUndefined();
    expect(lista.filter((c) => c.preferida)).toHaveLength(39); // 40 con enlace menos la desactivada
  });
  it('la URL de Spotify la decide el servidor: enlace directo o búsqueda', () => {
    cat.sembrarSiVacio(CSV);
    const con = cat.listar('Another One Bites')[0]!;
    const sin = cat.listar('Celebration')[0]!;
    expect(cat.urlSpotify(con.id)).toBe('https://open.spotify.com/track/1KPuohcXPmJYQfdyg9zKmR');
    expect(cat.urlSpotify(sin.id)).toBe('https://open.spotify.com/search/Celebration%20Kool%20%26%20The%20Gang');
    expect(cat.urlSpotify(99999)).toBeNull();
  });
});

describe('prioridad de canciones con enlace', () => {
  const lista = (n: number, preferidas: number): Cancion[] =>
    Array.from({ length: n }, (_, i) => ({ id: `c${i}`, titulo: `T${i}`, artista: `A${i}`, anio: 1980 + i, preferida: i < preferidas }));

  function turnos(config: ReturnType<typeof configCon>, canciones: Cancion[], cuantos: number): Cancion[] {
    const r = crearPartida(equipos(2), canciones, config);
    if (!r.ok) throw new Error(r.error);
    let p = ok(r.partida, { tipo: 'empezar' }, azarConSemilla(4));
    const salidas: Cancion[] = [];
    for (let i = 0; i < cuantos; i++) {
      p = ok(ok(p, { tipo: 'girar' }, azarConSemilla(i + 10)), { tipo: 'empezarPrueba' });
      salidas.push(p.estado.cancionActual!);
      p = ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: false } });
      if (p.estado.fase === 'ROBO') p = ok(p, { tipo: 'nadieRoba' });
      p = ok(p, { tipo: 'siguiente' });
    }
    return salidas;
  }

  it('con la opción activa salen antes las preferidas mientras queden', () => {
    // 20 canciones, 12 preferidas: 6 se reparten al empezar, quedan al menos 6 para los primeros turnos.
    const canciones = lista(20, 12);
    const config = configCon({ rondas: 5, priorizarPreferidas: true }, 'artista');
    const r = crearPartida(equipos(2), canciones, config);
    if (!r.ok) throw new Error(r.error);
    const inicio = ok(r.partida, { tipo: 'empezar' }, azarConSemilla(4));
    const enLineas = new Set(Object.values(inicio.estado.lineas).flat().map((c) => c.id));
    const preferidasLibres = canciones.filter((c) => c.preferida && !enLineas.has(c.id)).length;
    const salidas = turnos(config, canciones, Math.min(preferidasLibres, 6));
    expect(salidas.length).toBeGreaterThan(0);
    expect(salidas.every((c) => c.preferida)).toBe(true);
  });
  it('sin la opción no hay preferencia', () => {
    const config = configCon({ rondas: 5 }, 'artista');
    const salidas = turnos(config, lista(30, 3), 8);
    expect(salidas.some((c) => !c.preferida)).toBe(true);
  });
  it('si no queda ninguna preferida, salen las demás', () => {
    const config = configCon({ rondas: 3, priorizarPreferidas: true }, 'artista');
    const salidas = turnos(config, lista(20, 0), 4);
    expect(salidas).toHaveLength(4);
  });
  it('la opción por defecto está desactivada', () => {
    expect(CONFIG_POR_DEFECTO.priorizarPreferidas ?? false).toBe(false);
  });
});
