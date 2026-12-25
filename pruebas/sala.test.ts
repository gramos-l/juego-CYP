import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONFIG_POR_DEFECTO, azarConSemilla } from '../juego';
import { MIGRACIONES, VERSION_ESQUEMA, abrirBd, versionDe } from '../servidor/bd';
import { abrirBdConCopias, listarCopias } from '../servidor/copias';
import { MAX_JUGADORES_POR_EQUIPO, Sala, limpiarNombre } from '../servidor/sala';
import { Sesion, codigoAleatorio } from '../servidor/sesion';
import { canciones, entrar, equipos } from './ayudas';

let carpeta: string;
const abiertas: DatabaseSync[] = [];
beforeEach(() => {
  carpeta = mkdtempSync(join(tmpdir(), 'ruleta-sala-'));
});
afterEach(() => {
  for (const db of abiertas.splice(0)) if (db.isOpen) db.close();
  rmSync(carpeta, { recursive: true, force: true });
});

const id = (n: number) => `movil-${String(n).padStart(4, '0')}`;

function nuevaSala(numEquipos = 4, codigo = 'ABCD') {
  const db = abrirBd(join(carpeta, 'ruleta.sqlite'));
  abiertas.push(db);
  const r = Sesion.nueva(db, equipos(numEquipos), canciones(60), CONFIG_POR_DEFECTO, { codigo: () => codigo });
  if (!r.ok) throw new Error(r.error);
  const sala = new Sala(db, r.sesion.partidaId, equipos(numEquipos).map((e) => e.id));
  return { db, sesion: r.sesion, sala };
}

describe('entrada de jugadores', () => {
  it('un móvil entra con nombre y equipo y aparece en la lista', () => {
    const { sala } = nuevaSala();
    const r = entrar(sala, id(1), 'Lucía', 'e2');
    expect(r.ok && r.nuevo).toBe(true);
    expect(sala.listar()).toMatchObject([{ id: id(1), nombre: 'Lucía', equipoId: 'e2', conMovil: true, foto: 0 }]);
    expect(sala.listar()[0]?.publico).toMatch(/^[0-9a-f]{16}$/);
  });
  it('si el móvil vuelve con el mismo identificador no se duplica ni cambia de equipo', () => {
    const { sala } = nuevaSala();
    entrar(sala, id(1), 'Lucía', 'e2');
    const otra = entrar(sala, id(1), 'Otro nombre', 'e4');
    expect(otra.ok && otra.nuevo).toBe(false);
    expect(otra.ok && otra.jugador).toMatchObject({ nombre: 'Lucía', equipoId: 'e2' });
    expect(sala.listar()).toHaveLength(1);
  });
  it('con la entrada cerrada rechaza a los nuevos pero deja volver a los que ya estaban', () => {
    const { sala } = nuevaSala();
    entrar(sala, id(1), 'Lucía', 'e1');
    sala.fijarEntrada(false);
    const tarde = entrar(sala, id(2), 'Pablo', 'e1');
    expect(tarde.ok).toBe(false);
    expect(entrar(sala, id(1), 'Lucía', 'e1').ok).toBe(true);
    sala.fijarEntrada(true);
    expect(entrar(sala, id(2), 'Pablo', 'e1').ok).toBe(true);
  });
  it('un nombre solo lo puede tener un móvil, y solo valen los de la lista', () => {
    const { sala } = nuevaSala();
    expect(entrar(sala, id(1), 'Ana', 'e1').ok).toBe(true);
    const segundo = entrar(sala, id(2), 'Ana', 'e1');
    expect(!segundo.ok && segundo.error).toMatch(/otro móvil/);
    expect(sala.elegir(id(3), 'ffffffffffffffff').ok).toBe(false);
    expect(sala.elegir(id(3), undefined).ok).toBe(false);
    expect(sala.listar().map((j) => j.nombre)).toEqual(['Ana']);
  });
  it('soltar el móvil deja a la persona en la lista, en su equipo y con su foto', () => {
    const { sala } = nuevaSala();
    entrar(sala, id(1), 'Ana', 'e2');
    sala.ponerFoto(id(1));
    const publico = sala.obtener(id(1))!.publico;
    expect(sala.liberar(id(1))).toBe(true);
    expect(sala.obtener(id(1))).toBeNull();
    expect(sala.listar()).toMatchObject([{ nombre: 'Ana', equipoId: 'e2', conMovil: false, foto: 1, publico }]);
    expect(sala.elegir(id(2), publico).ok).toBe(true);
    expect(sala.liberar('noexiste00')).toBe(false);
  });
  it('40 móviles entrando a la vez: todos dentro, ninguno duplicado, ningún equipo pasa de 10', () => {
    const { sala } = nuevaSala(4);
    for (let i = 0; i < 40; i++) expect(entrar(sala, id(i), `Invitado ${i}`, `e${(i % 4) + 1}`).ok).toBe(true);
    for (let i = 0; i < 40; i++) entrar(sala, id(i), 'otra vez', 'e1'); // reconexiones
    const lista = sala.listar();
    expect(lista).toHaveLength(40);
    expect(new Set(lista.map((j) => j.id)).size).toBe(40);
    for (const e of ['e1', 'e2', 'e3', 'e4']) {
      expect(lista.filter((j) => j.equipoId === e)).toHaveLength(MAX_JUGADORES_POR_EQUIPO);
    }
  });
  it('un equipo lleno rechaza al undécimo', () => {
    const { sala } = nuevaSala();
    for (let i = 0; i < 10; i++) entrar(sala, id(i), `J${i}`, 'e1');
    const r = entrar(sala, id(10), 'J10', 'e1');
    expect(!r.ok && r.error).toMatch(/completo/);
    expect(entrar(sala, id(10), 'J10', 'e2').ok).toBe(true);
  });
  it('rechaza equipos inexistentes e identificadores raros', () => {
    const { sala } = nuevaSala();
    expect(entrar(sala, id(1), 'Ana', 'e99').ok).toBe(false);
    expect(entrar(sala, 'corto', 'Ana', 'e1').ok).toBe(false);
    expect(entrar(sala, "x'; DROP TABLE jugadores;--", 'Ana', 'e1').ok).toBe(false);
    expect(sala.listar().filter((p) => p.conMovil)).toHaveLength(0);
  });
});

describe('nombres', () => {
  it('limpia espacios y caracteres de control', () => {
    expect(limpiarNombre('  Ana   María \n')).toBe('Ana María');
    expect(limpiarNombre('A\u0000n\u202ea')).toBe('A n a');
  });
  it('rechaza vacíos, demasiado largos y valores que no son texto', () => {
    expect(limpiarNombre('   ')).toBeNull();
    expect(limpiarNombre('x'.repeat(31))).toBeNull();
    expect(limpiarNombre('x'.repeat(30))).toBe('x'.repeat(30));
    expect(limpiarNombre(42)).toBeNull();
    expect(limpiarNombre(null)).toBeNull();
    expect(limpiarNombre({ nombre: 'Ana' })).toBeNull();
  });
  it('cuenta caracteres y no bytes (emoji y tildes)', () => {
    expect(limpiarNombre('Ñandú 🎉'.repeat(3))).not.toBeNull();
  });
  it('el HTML se guarda como texto: se escapa al pintarlo, no al guardarlo', () => {
    const { sala } = nuevaSala();
    entrar(sala, id(1), '<img src=x onerror=alert(1)>', 'e1');
    expect(sala.listar()[0]!.nombre).toBe('<img src=x onerror=alert(1)>');
  });
});

describe('gestión por el DJ', () => {
  it('añade a alguien sin móvil, lo cambia de equipo, lo renombra y lo quita', () => {
    const { sala } = nuevaSala();
    const alta = sala.anadir('Abuela', 'e1');
    expect(alta.ok && alta.jugador.conMovil).toBe(false);
    const jugadorId = alta.ok ? alta.jugador.id : '';
    expect(sala.cambiarEquipo(jugadorId, 'e3').ok).toBe(true);
    expect(sala.obtener(jugadorId)!.equipoId).toBe('e3');
    expect(sala.renombrar(jugadorId, 'Abuela Pepa').ok).toBe(true);
    expect(sala.obtener(jugadorId)!.nombre).toBe('Abuela Pepa');
    expect(sala.quitar(jugadorId)).toBe(true);
    expect(sala.quitar(jugadorId)).toBe(false);
    expect(sala.listar()).toHaveLength(0);
  });
  it('cambiar de equipo respeta el máximo y los equipos que existen', () => {
    const { sala } = nuevaSala();
    for (let i = 0; i < 10; i++) entrar(sala, id(i), `J${i}`, 'e1');
    entrar(sala, id(10), 'Otro', 'e2');
    expect(sala.cambiarEquipo(id(10), 'e1').ok).toBe(false);
    expect(sala.cambiarEquipo(id(10), 'e99').ok).toBe(false);
    expect(sala.cambiarEquipo('noexiste00', 'e1').ok).toBe(false);
  });
  it('un jugador quitado puede volver a entrar con el mismo móvil si la entrada está abierta', () => {
    const { sala } = nuevaSala();
    entrar(sala, id(1), 'Ana', 'e1');
    sala.quitar(id(1));
    expect(entrar(sala, id(1), 'Ana', 'e2').ok).toBe(true);
  });
  it('el reparto al azar es equilibrado y no pierde a nadie', () => {
    const { sala } = nuevaSala(4);
    // e1 admite solo 10: los 8 que sobran se rechazan y entran en e2.
    for (let i = 0; i < 18; i++) {
      if (!entrar(sala, id(i), `J${i}`, 'e1').ok) entrar(sala, id(i), `J${i}`, 'e2');
    }
    const lista = sala.repartirAlAzar(azarConSemilla(5));
    expect(lista).toHaveLength(18);
    const porEquipo = ['e1', 'e2', 'e3', 'e4'].map((e) => lista.filter((j) => j.equipoId === e).length);
    expect(Math.max(...porEquipo) - Math.min(...porEquipo)).toBeLessThanOrEqual(1);
    expect(porEquipo.reduce((a, b) => a + b, 0)).toBe(18);
  });
  it('la lista se añade de golpe, sin equipo, y avisa de los repetidos', () => {
    const { sala } = nuevaSala();
    const r = sala.anadirVarios('Carmen\nPepe, Íñigo\n\n  carmén ');
    expect(r.anadidos).toBe(3);
    expect(r.errores).toHaveLength(1);
    expect(sala.listar().map((j) => [j.nombre, j.equipoId, j.conMovil])).toEqual([['Carmen', '', false], ['Pepe', '', false], ['Íñigo', '', false]]);
    sala.repartirAlAzar(azarConSemilla(1));
    expect(sala.listar().every((j) => j.equipoId !== '')).toBe(true);
    sala.deshacerEquipos();
    expect(sala.listar().every((j) => j.equipoId === '')).toBe(true);
  });
  it('el reparto con la misma semilla da el mismo resultado', () => {
    const a = nuevaSala(3).sala;
    for (let i = 0; i < 9; i++) entrar(a, id(i), `J${i}`, 'e1');
    const primero = a.repartirAlAzar(azarConSemilla(9)).map((j) => `${j.id}:${j.equipoId}`);
    const segundo = a.repartirAlAzar(azarConSemilla(9)).map((j) => `${j.id}:${j.equipoId}`);
    expect(segundo).toEqual(primero);
  });
});

describe('persistencia de la sala', () => {
  it('los jugadores y el estado de la entrada sobreviven a cerrar y reabrir', () => {
    const { db, sala, sesion } = nuevaSala();
    entrar(sala, id(1), 'Lucía', 'e2');
    sala.fijarEntrada(false);
    db.close();

    const db2 = abrirBd(join(carpeta, 'ruleta.sqlite'));
    abiertas.push(db2);
    const sesion2 = Sesion.continuar(db2)!;
    const sala2 = new Sala(db2, sesion2.partidaId, ['e1', 'e2', 'e3', 'e4']);
    expect(sesion2.partidaId).toBe(sesion.partidaId);
    expect(sala2.listar().map((j) => j.nombre)).toEqual(['Lucía']);
    expect(sala2.entradaAbierta()).toBe(false);
  });
  it('cada partida nueva tiene otro código y su propia lista de jugadores', () => {
    const { db, sala, sesion } = nuevaSala(4, 'AAAA');
    entrar(sala, id(1), 'Lucía', 'e1');
    const r = Sesion.nueva(db, equipos(4), canciones(60), CONFIG_POR_DEFECTO, { codigo: () => 'BBBB' });
    if (!r.ok) throw new Error(r.error);
    expect(sesion.codigo).toBe('AAAA');
    expect(r.sesion.codigo).toBe('BBBB');
    expect(new Sala(db, r.sesion.partidaId, ['e1']).listar()).toHaveLength(0);
    expect(Sesion.continuar(db)!.codigo).toBe('BBBB');
  });
  it('los códigos generados usan solo letras y cifras sin confusión', () => {
    for (let i = 0; i < 200; i++) expect(codigoAleatorio()).toMatch(/^[A-HJ-NP-Z2-9]{4}$/);
    expect(new Set(Array.from({ length: 50 }, () => codigoAleatorio())).size).toBeGreaterThan(40);
  });
});

describe('migración v1 -> v2', () => {
  it('conserva los datos, añade las tablas nuevas y guarda una copia previa', () => {
    const ruta = join(carpeta, 'vieja.sqlite');
    const copias = join(carpeta, 'copias');

    // Una base tal como la dejaba la versión 1.
    const vieja = new DatabaseSync(ruta);
    vieja.exec(MIGRACIONES[0] as string);
    vieja.exec('PRAGMA user_version = 1');
    vieja
      .prepare('INSERT INTO partidas (creada, equipos, canciones, config) VALUES (?, ?, ?, ?)')
      .run('2026-12-01T00:00:00Z', JSON.stringify(equipos(2)), JSON.stringify(canciones(40)), JSON.stringify(CONFIG_POR_DEFECTO));
    vieja.close();

    const db = abrirBdConCopias(ruta, copias);
    abiertas.push(db);
    expect(versionDe(db)).toBe(VERSION_ESQUEMA);
    const fila = db.prepare('SELECT codigo, entrada_abierta FROM partidas').get() as { codigo: string; entrada_abierta: number };
    expect(fila).toMatchObject({ codigo: '', entrada_abierta: 1 });
    expect(Sesion.continuar(db)).not.toBeNull();

    const guardadas = listarCopias(copias);
    expect(guardadas).toHaveLength(1);
    expect(guardadas[0]).toContain('antes-de-migrar-v1');
    // La copia es la base antigua: sigue en la versión 1.
    const copia = new DatabaseSync(guardadas[0] as string, { readOnly: true });
    expect(versionDe(copia)).toBe(1);
    copia.close();
  });
  it('una base nueva no genera copia previa', () => {
    const copias = join(carpeta, 'copias');
    abiertas.push(abrirBdConCopias(join(carpeta, 'nueva.sqlite'), copias));
    expect(existsSync(copias)).toBe(false);
  });
});

describe('migración v6 -> v7', () => {
  it('admite años desde el 1000 y conserva canciones y pistas de Spotify', () => {
    const ruta = join(carpeta, 'v6.sqlite');
    const vieja = new DatabaseSync(ruta);
    vieja.exec('PRAGMA foreign_keys = ON');
    for (const m of MIGRACIONES.slice(0, 6)) vieja.exec(m);
    vieja.exec('PRAGMA user_version = 6');
    vieja.prepare("INSERT INTO canciones (id, titulo, artista, anio, clave) VALUES (5, 'Uno', 'A', 1980, 'uno|a'), (9, 'Dos', 'B', 1990, 'dos|b')").run();
    vieja.prepare("INSERT INTO spotify_pistas VALUES (5, 'h', 'ok', 'spotify:track:x', 'Uno', 'A', 'hoy')").run();
    expect(() => vieja.prepare("INSERT INTO canciones (titulo, artista, anio, clave) VALUES ('Canon', 'Pachelbel', 1680, 'canon|p')").run()).toThrow();
    vieja.close();

    const db = abrirBdConCopias(ruta, join(carpeta, 'copias-v6'));
    abiertas.push(db);
    expect(versionDe(db)).toBe(VERSION_ESQUEMA);
    expect(db.prepare('SELECT id, anio FROM canciones ORDER BY id').all()).toEqual([{ id: 5, anio: 1980 }, { id: 9, anio: 1990 }]);
    expect(db.prepare('SELECT cancion_id, uri FROM spotify_pistas').all()).toEqual([{ cancion_id: 5, uri: 'spotify:track:x' }]);
    db.prepare("INSERT INTO canciones (titulo, artista, anio, clave) VALUES ('Canon', 'Pachelbel', 1680, 'canon|p')").run();
    expect((db.prepare("SELECT id FROM canciones WHERE titulo = 'Canon'").get() as { id: number }).id).toBe(10);
    // La clave ajena sigue viva: borrar la canción borra su pista.
    db.prepare('DELETE FROM canciones WHERE id = 5').run();
    expect(db.prepare('SELECT count(*) AS n FROM spotify_pistas').get()).toEqual({ n: 0 });
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });
});
