import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONFIG_POR_DEFECTO } from '../juego';
import { abrirBd } from '../servidor/bd';
import { COPIAS_A_CONSERVAR, crearCopia, listarCopias, restaurarCopia } from '../servidor/copias';
import { Sesion } from '../servidor/sesion';
import { canciones, equipos } from './ayudas';

let carpeta: string;
let rutaBd: string;
let copias: string;

beforeEach(() => {
  carpeta = mkdtempSync(join(tmpdir(), 'ruleta-copias-'));
  rutaBd = join(carpeta, 'ruleta.sqlite');
  copias = join(carpeta, 'copias');
});
afterEach(() => rmSync(carpeta, { recursive: true, force: true }));

function partidaGuardada() {
  const db = abrirBd(rutaBd);
  const r = Sesion.nueva(db, equipos(3), canciones(40), CONFIG_POR_DEFECTO, { semilla: () => 1 });
  if (!r.ok) throw new Error(r.error);
  r.sesion.ejecutar({ id: 'e', accion: { tipo: 'empezar' } });
  r.sesion.ejecutar({ id: 'g', accion: { tipo: 'girar' } });
  return { db, sesion: r.sesion };
}

describe('copias de seguridad', () => {
  it('crea una copia legible con la partida dentro, con la base abierta', async () => {
    const { db, sesion } = partidaGuardada();
    const ruta = await crearCopia(db, copias);
    const copia = abrirBd(ruta);
    expect(Sesion.continuar(copia)!.partida.estado).toEqual(sesion.partida.estado);
    copia.close();
    db.close();
  });
  it('conserva solo las 10 últimas', async () => {
    const db = abrirBd(rutaBd);
    for (let i = 0; i < COPIAS_A_CONSERVAR + 3; i++) {
      await crearCopia(db, copias, '', new Date(Date.UTC(2026, 11, 22, 18, 0, i)));
    }
    const lista = listarCopias(copias);
    expect(lista).toHaveLength(COPIAS_A_CONSERVAR);
    expect(lista[0]).toContain('180012'); // la más reciente primero
    expect(lista.at(-1)).toContain('180003'); // las 3 más antiguas se podaron
    db.close();
  });
  it('copia, borra los datos y restaura: la partida vuelve igual', async () => {
    const { db, sesion } = partidaGuardada();
    const esperado = JSON.parse(JSON.stringify(sesion.partida.estado));
    const copia = await crearCopia(db, copias);
    db.close();

    for (const sufijo of ['', '-wal', '-shm']) rmSync(rutaBd + sufijo, { force: true });
    expect(existsSync(rutaBd)).toBe(false);

    const previa = await restaurarCopia(copia, rutaBd, copias);
    expect(previa).toBeNull(); // no había base que guardar antes

    const restaurada = abrirBd(rutaBd);
    expect(JSON.parse(JSON.stringify(Sesion.continuar(restaurada)!.partida.estado))).toEqual(esperado);
    restaurada.close();
  });
  it('restaurar guarda antes el estado actual', async () => {
    const { db, sesion } = partidaGuardada();
    const copia = await crearCopia(db, copias, 'inicial');
    sesion.ejecutar({ id: 'p', accion: { tipo: 'empezarPrueba' } }); // avanza después de la copia
    db.close();

    const previa = await restaurarCopia(copia, rutaBd, copias);
    expect(previa).toContain('antes-de-restaurar');

    const actual = abrirBd(rutaBd);
    expect(Sesion.continuar(actual)!.partida.estado.fase).toBe('GIRANDO'); // volvió a la copia
    actual.close();
    const guardada = abrirBd(previa!);
    expect(Sesion.continuar(guardada)!.partida.estado.fase).toBe('PRUEBA'); // lo perdido sigue a salvo
    guardada.close();
  });
  it('rechaza restaurar un archivo que no es una copia sin tocar la base', async () => {
    const { db, sesion } = partidaGuardada();
    db.close();
    const falso = join(carpeta, 'falso.sqlite');
    writeFileSync(falso, 'esto no es sqlite');
    await expect(restaurarCopia(falso, rutaBd, copias)).rejects.toThrow();
    await expect(restaurarCopia(join(carpeta, 'noexiste.sqlite'), rutaBd, copias)).rejects.toThrow(/No existe/);
    const intacta = abrirBd(rutaBd);
    expect(Sesion.continuar(intacta)!.partida.estado).toEqual(sesion.partida.estado);
    intacta.close();
  });
});
