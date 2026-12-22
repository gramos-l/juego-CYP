import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { abrirBd } from '../servidor/bd';
import { Boda } from '../servidor/boda';

let db: DatabaseSync;
let boda: Boda;

beforeEach(() => {
  db = abrirBd(':memory:');
  db.prepare("INSERT INTO partidas (id, creada, equipos, canciones, config) VALUES (1, 'hoy', '[]', '[]', '{}')").run();
  boda = new Boda(db, 1);
});
afterEach(() => db.close());

describe('lista de la boda', () => {
  it('el DJ apunta canciones y no se duplican (aunque cambien mayúsculas o tildes)', () => {
    expect(boda.apuntar('Bésame Mucho', 'Consuelo Velázquez')).toMatchObject({ ok: true });
    expect(boda.apuntar('besame mucho', 'CONSUELO VELAZQUEZ')).toEqual({ ok: false, error: 'Esa canción ya está en la lista de la boda.' });
    expect(boda.contar()).toBe(1);
  });
  it('rechaza vacíos y textos demasiado largos', () => {
    expect(boda.apuntar('', 'X').ok).toBe(false);
    expect(boda.apuntar('X', '   ').ok).toBe(false);
    expect(boda.apuntar(5, 'X').ok).toBe(false);
    expect(boda.apuntar('a'.repeat(500), 'X').ok).toBe(false);
    expect(boda.apuntar('!!!', '???').ok).toBe(false);
  });
  it('cada ganador tiene una sola canción y puede cambiarla', () => {
    const a = boda.proponer('j1', 'Ana', 'Hallelujah', 'Jeff Buckley');
    expect(a).toMatchObject({ ok: true });
    boda.proponer('j1', 'Ana', 'Perfect', 'Ed Sheeran');
    expect(boda.contar()).toBe(1);
    expect(boda.deJugador('j1')).toMatchObject({ titulo: 'Perfect', origen: 'ganador' });
  });
  it('dos ganadores no pueden proponer la misma canción', () => {
    boda.proponer('j1', 'Ana', 'Perfect', 'Ed Sheeran');
    expect(boda.proponer('j2', 'Luis', 'perfect', 'ed sheeran').ok).toBe(false);
  });
  it('quien repite su propia canción no recibe error', () => {
    boda.proponer('j1', 'Ana', 'Perfect', 'Ed Sheeran');
    expect(boda.proponer('j1', 'Ana', 'Perfect', 'Ed Sheeran').ok).toBe(true);
  });
  it('se puede borrar', () => {
    const r = boda.apuntar('A', 'B');
    if (!r.ok) throw new Error('no se apuntó');
    expect(boda.borrar(r.cancion.id)).toBe(true);
    expect(boda.borrar(r.cancion.id)).toBe(false);
  });
  it('exporta texto y CSV protegiendo las fórmulas', () => {
    boda.apuntar('=HYPERLINK("x")', 'Mala; Idea');
    boda.apuntar('Normal', 'Artista');
    expect(boda.exportarTexto()).toBe('=HYPERLINK("x") - Mala; Idea\nNormal - Artista\n');
    const csv = boda.exportarCsv().split('\n');
    expect(csv[0]).toBe('título; artista; elegida por');
    expect(csv[1]).toBe(`"'=HYPERLINK(""x"")"; "Mala; Idea"; DJ`);
    expect(csv[2]).toBe('Normal; Artista; DJ');
  });
  it('la lista vacía exporta vacío', () => {
    expect(boda.exportarTexto()).toBe('');
  });
});
