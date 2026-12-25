import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Aplicacion } from '../servidor/aplicacion';

const CSV = readFileSync(new URL('../canciones.csv', import.meta.url), 'utf8');
let raiz: string;
const abiertas: Aplicacion[] = [];

const abrir = () => {
  const a = Aplicacion.abrir(raiz, { csvInicial: CSV });
  abiertas.push(a);
  return a;
};
let n = 0;
const control = (a: Aplicacion, accion: Parameters<Aplicacion['juego']['desdeControl']>[1]) => {
  const r = a.juego.desdeControl(`t${++n}`, accion);
  if (!r.ok) throw new Error(`${accion.tipo}: ${r.error}`);
};

beforeEach(() => {
  raiz = mkdtempSync(join(tmpdir(), 'ruleta-app-'));
});
afterEach(() => {
  for (const a of abiertas.splice(0)) a.cerrar();
  rmSync(raiz, { recursive: true, force: true });
});

describe('primer arranque', () => {
  it('crea las carpetas, carga las 327 canciones y deja una partida vacía de 4 equipos', () => {
    const a = abrir();
    for (const c of ['copias', 'fotos', 'musica', 'registros']) expect(existsSync(join(raiz, c)), c).toBe(true);
    expect(a.catalogo.contar()).toBe(327);
    expect(a.juego.partida.estado.fase).toBe('INICIO');
    expect(a.juego.partida.estado.equipos.map((e) => e.nombre)).toEqual(['Equipo 1', 'Equipo 2', 'Equipo 3', 'Equipo 4']);
    expect(a.partidaEnCurso()).toBe(false);
  });
});

describe('continuar', () => {
  it('al reabrir continúa la última partida en el mismo punto', () => {
    const a = abrir();
    control(a, { tipo: 'empezar' });
    control(a, { tipo: 'girar' });
    const antes = JSON.stringify(a.juego.partida.estado);
    const codigo = a.juego.sesion.codigo;
    a.cerrar();

    const b = abrir();
    expect(JSON.stringify(b.juego.partida.estado)).toBe(antes);
    expect(b.juego.sesion.codigo).toBe(codigo);
    expect(b.partidaEnCurso()).toBe(true);
    expect(b.catalogo.contar()).toBe(327); // no se vuelve a sembrar
  });
});

describe('cambiar equipos antes de empezar', () => {
  it('cambia el número de equipos y conserva los ajustes elegidos', async () => {
    const a = abrir();
    await a.nuevaPartida(['A', 'B', 'C', 'D'], { rondas: 7, priorizarPreferidas: true });
    expect(await a.cambiarEquipos(['Rojos', 'Azules', 'Verdes', 'Amarillos', 'Morados', 'Naranjas'])).toEqual({ ok: true });
    const e = a.juego.partida.estado;
    expect(e.equipos.map((x) => x.nombre)).toEqual(['Rojos', 'Azules', 'Verdes', 'Amarillos', 'Morados', 'Naranjas']);
    expect(e.config.rondas).toBe(7);
    expect(e.config.priorizarPreferidas).toBe(true);
    expect(e.ordenTurnos).toHaveLength(6 * 7);
  });
  it('conserva a los jugadores y deja sin equipo a los de un equipo que desaparece', async () => {
    const a = abrir();
    const ana = a.juego.sala.anadir('Ana', 'e1');
    const luis = a.juego.sala.anadir('Luis', 'e4');
    if (!ana.ok || !luis.ok) throw new Error('alta');
    expect(await a.cambiarEquipos(['X', 'Y'])).toEqual({ ok: true });
    const porNombre = Object.fromEntries(a.juego.sala.listar().map((j) => [j.nombre, j.equipoId]));
    expect(porNombre).toEqual({ Ana: 'e1', Luis: '' });
  });
  it('se rechaza con la partida empezada y no toca nada', async () => {
    const a = abrir();
    control(a, { tipo: 'empezar' });
    const codigo = a.juego.sesion.codigo;
    const r = await a.cambiarEquipos(['A', 'B', 'C']);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/ya ha empezado/);
    expect(a.juego.sesion.codigo).toBe(codigo);
  });
  it('valida igual que una partida nueva (2 a 8 equipos con nombre)', async () => {
    const a = abrir();
    expect((await a.cambiarEquipos(['Solo uno'])).ok).toBe(false);
    expect((await a.cambiarEquipos(Array.from({ length: 9 }, (_, i) => `E${i}`))).ok).toBe(false);
    expect((await a.cambiarEquipos(['A', ''])).ok).toBe(false);
    expect((await a.cambiarEquipos(undefined)).ok).toBe(false);
  });
});

describe('partida nueva', () => {
  it('guarda antes una copia, cambia el código y avisa al servidor', async () => {
    const a = abrir();
    let avisos = 0;
    a.alCambiarJuego = () => avisos++;
    const codigoViejo = a.juego.sesion.codigo;
    expect(await a.nuevaPartida(['Rojos', 'Azules', 'Verdes'])).toEqual({ ok: true });
    expect(avisos).toBe(1);
    expect(a.juego.sesion.codigo).not.toBe(codigoViejo);
    expect(a.juego.partida.estado.equipos.map((e) => e.nombre)).toEqual(['Rojos', 'Azules', 'Verdes']);
    expect(a.listarCopias().map((c) => c.nombre).some((nombre) => nombre.includes('inicio-partida'))).toBe(true);
  });
  it('usa solo las canciones activas', async () => {
    const a = abrir();
    for (const c of a.catalogo.listar().slice(0, 150)) a.catalogo.activar(c.id, false);
    await a.nuevaPartida(['A', 'B']);
    expect(a.juego.partida.estado.canciones).toHaveLength(177);
  });
  it('mezcla los ajustes recibidos con los de por defecto', async () => {
    const a = abrir();
    await a.nuevaPartida(['A', 'B'], { rondas: 2, pruebas: { artista: { activa: false, puntos: 3, segundos: 40 } } as never });
    const c = a.juego.partida.estado.config;
    expect(c.rondas).toBe(2);
    expect(c.pruebas.artista).toEqual({ activa: false, puntos: 3, segundos: 40 });
    expect(c.pruebas.titulo).toEqual({ activa: true, puntos: 1, segundos: 20 });
  });
  it('rechaza equipos y ajustes no válidos sin tocar la partida actual', async () => {
    const a = abrir();
    const codigo = a.juego.sesion.codigo;
    for (const equipos of [['Solo uno'], ['A', ''], ['A', 7], 'no es lista', undefined, Array.from({ length: 9 }, (_, i) => `E${i}`)]) {
      expect((await a.nuevaPartida(equipos)).ok, JSON.stringify(equipos)).toBe(false);
    }
    expect((await a.nuevaPartida(['A', 'B'], { rondas: 0 })).ok).toBe(false);
    expect((await a.nuevaPartida(['A', 'B'], { rondas: 31 })).ok).toBe(false);
    expect(a.juego.sesion.codigo).toBe(codigo);
  });
  it('falla con claridad si no hay canciones suficientes', async () => {
    const a = abrir();
    for (const c of a.catalogo.listar()) a.catalogo.activar(c.id, false);
    const r = await a.nuevaPartida(['A', 'B']);
    expect(!r.ok && r.error).toMatch(/canciones/);
  });
});

describe('copias y restauración', () => {
  it('restaurar devuelve la partida a como estaba en la copia y guarda antes lo actual', async () => {
    const a = abrir();
    control(a, { tipo: 'empezar' });
    const copia = await a.hacerCopia();
    const fasesAntes = a.juego.partida.estado.fase;
    control(a, { tipo: 'girar' });
    control(a, { tipo: 'empezarPrueba' });
    expect(a.juego.partida.estado.fase).toBe('PRUEBA');
    let avisos = 0;
    a.alCambiarJuego = () => avisos++;

    expect(await a.restaurar(copia.nombre)).toEqual({ ok: true });
    expect(a.juego.partida.estado.fase).toBe(fasesAntes);
    expect(avisos).toBe(1);
    expect(a.listarCopias().some((c) => c.nombre.includes('antes-de-restaurar'))).toBe(true);
    // Se puede seguir jugando tras restaurar.
    control(a, { tipo: 'girar' });
    expect(a.juego.partida.estado.fase).toBe('GIRANDO');
  });
  it('solo restaura copias de la carpeta: nada de rutas ni nombres inventados', async () => {
    const a = abrir();
    await a.hacerCopia();
    writeFileSync(join(raiz, 'fuera.sqlite'), 'basura');
    for (const nombre of ['../fuera.sqlite', join(raiz, 'fuera.sqlite'), 'noexiste.sqlite', '', 42, null]) {
      expect((await a.restaurar(nombre)).ok, String(nombre)).toBe(false);
    }
    expect(a.juego.partida.estado.fase).toBe('INICIO'); // sigue todo igual
  });
  it('una copia corrupta no estropea la partida actual', async () => {
    const a = abrir();
    control(a, { tipo: 'empezar' });
    writeFileSync(join(raiz, 'copias', 'ruleta-99999999-000000-000-rota.sqlite'), 'esto no es sqlite');
    expect((await a.restaurar('ruleta-99999999-000000-000-rota.sqlite')).ok).toBe(false);
    expect(a.juego.partida.estado.fase).toBe('TURNO');
  });
});

describe('borrar todos los datos', () => {
  it('borra la base, las fotos y las copias, pero deja la música del usuario', async () => {
    const a = abrir();
    control(a, { tipo: 'empezar' });
    await a.hacerCopia();
    writeFileSync(join(raiz, 'fotos', 'ana.jpg'), 'foto');
    writeFileSync(join(raiz, 'musica', 'cancion.mp3'), 'audio');
    a.catalogo.anadir({ titulo: 'Zzz Título Propio', artista: 'Yo', anio: 2000 });

    expect(await a.borrarTodo()).toEqual({ ok: true });

    expect(existsSync(join(raiz, 'fotos', 'ana.jpg'))).toBe(false);
    expect(readdirSync(join(raiz, 'copias'))).toEqual([]);
    expect(readFileSync(join(raiz, 'musica', 'cancion.mp3'), 'utf8')).toBe('audio');
    expect(a.catalogo.contar()).toBe(327); // lista inicial de nuevo, sin la canción propia
    expect(a.catalogo.listar('Zzz Título Propio')).toEqual([]);
    expect(a.juego.partida.estado.fase).toBe('INICIO');
  });
});

/** Cierra la aplicación y estropea su última partida con una acción que ya no existe, como haría una versión antigua. */
async function estropearUltimaPartida(a: Aplicacion): Promise<void> {
  a.cerrar();
  abiertas.splice(abiertas.indexOf(a), 1);
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(join(raiz, 'ruleta.sqlite'));
  const { id } = db.prepare('SELECT id FROM partidas ORDER BY id DESC LIMIT 1').get() as { id: number };
  db.prepare('INSERT INTO acciones (partida_id, n, id_cliente, tipo, accion, semilla) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, 999, 'c:antigua', 'accion', JSON.stringify({ tipo: 'robar', equipoId: 'e2' }), 1);
  db.close();
}

describe('la partida en espera al arrancar', () => {
  // Si el servidor no arranca, el DJ no puede entrar a Control a arreglar la lista: tiene que poder crearse siempre.
  it('si el DJ había desactivado todas las canciones, arranca igual con la lista entera', async () => {
    const a = abrir();
    await a.nuevaPartida(['Renos', 'Estrellas'], {});
    for (const c of a.catalogo.listar()) a.catalogo.activar(c.id, false);
    await estropearUltimaPartida(a);

    const b = abrir();
    expect(b.juego.partida.estado.fase).toBe('INICIO');
    expect(b.juego.partida.estado.equipos.map((e) => e.nombre)).toEqual(['Renos', 'Estrellas']);
    expect(b.juego.partida.estado.canciones).toHaveLength(327);
    // Las canciones siguen desactivadas: una partida nueva lo sigue explicando.
    const r = await b.nuevaPartida(['A', 'B']);
    expect(!r.ok && r.error).toMatch(/canciones/);
  });
  it('si ninguna canción activa es de 1950 a 2029, arranca sin «Año de la canción»', async () => {
    const a = abrir();
    await a.nuevaPartida(['Renos', 'Estrellas'], {});
    for (const c of a.catalogo.listar()) a.catalogo.activar(c.id, false);
    for (const anio of [1720, 1801, 1888]) a.catalogo.anadir({ titulo: `Clásica ${anio}`, artista: 'Orquesta', anio });
    await estropearUltimaPartida(a);

    const b = abrir();
    const { canciones, config } = b.juego.partida.estado;
    expect(canciones.map((c) => c.titulo)).toEqual(['Clásica 1720', 'Clásica 1801', 'Clásica 1888']);
    expect(config.pruebas.decada.activa).toBe(false);
    expect(config.pruebas.cronologia.activa).toBe(true);
  });
  it('lo mismo en el primer arranque, con una lista inicial sin canciones de esos años', () => {
    const clasicas = 'título; artista; año\nPrimera; Orquesta; 1720\nSegunda; Orquesta; 1801\nTercera; Orquesta; 1888\n';
    const a = Aplicacion.abrir(raiz, { csvInicial: clasicas });
    abiertas.push(a);
    expect(a.juego.partida.estado.canciones).toHaveLength(3);
    expect(a.juego.partida.estado.config.pruebas.decada.activa).toBe(false);
  });
});

describe('partida guardada con robo (reglas antiguas)', () => {
  it('no se reproduce a medias: se archiva con copia y se empieza otra con los mismos equipos', async () => {
    const a = abrir();
    await a.nuevaPartida(['Renos', 'Estrellas'], {});
    control(a, { tipo: 'empezar' });
    control(a, { tipo: 'girar' });
    a.cerrar();
    abiertas.splice(abiertas.indexOf(a), 1);

    // Una acción que dejó de existir, como las que guardaba la versión con robo.
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(join(raiz, 'ruleta.sqlite'));
    const { id, n } = db.prepare('SELECT partida_id AS id, max(n) AS n FROM acciones GROUP BY partida_id ORDER BY partida_id DESC LIMIT 1').get() as { id: number; n: number };
    db.prepare('INSERT INTO acciones (partida_id, n, id_cliente, tipo, accion, semilla) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, n + 1, 'c:antigua', 'accion', JSON.stringify({ tipo: 'robar', equipoId: 'e2' }), 1);
    db.close();

    const b = abrir();
    expect(b.juego.partida.estado.fase).toBe('INICIO');
    expect(b.juego.partida.estado.equipos.map((e) => e.nombre)).toEqual(['Renos', 'Estrellas']);
    expect(readdirSync(join(raiz, 'copias')).some((f) => f.includes('partida-no-recuperable'))).toBe(true);
  });
});
