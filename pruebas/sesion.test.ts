import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONFIG_POR_DEFECTO, marcador, type Accion, type Partida } from '../juego';
import { VERSION_ESQUEMA, abrirBd, versionDe } from '../servidor/bd';
import { Sesion } from '../servidor/sesion';
import { canciones, configCon, equipos } from './ayudas';

let carpeta: string;
let ruta: string;
const abiertas: DatabaseSync[] = [];

const abrir = (r = ruta) => {
  const db = abrirBd(r);
  abiertas.push(db);
  return db;
};

beforeEach(() => {
  carpeta = mkdtempSync(join(tmpdir(), 'ruleta-'));
  ruta = join(carpeta, 'ruleta.sqlite');
});
afterEach(() => {
  for (const db of abiertas.splice(0)) if (db.isOpen) db.close();
  rmSync(carpeta, { recursive: true, force: true });
});

/** Semillas predecibles: 1, 2, 3... */
const contador = () => {
  let n = 0;
  return () => ++n;
};

function nueva(db: DatabaseSync, config = CONFIG_POR_DEFECTO): Sesion {
  const r = Sesion.nueva(db, equipos(3), canciones(40), config, { semilla: contador() });
  if (!r.ok) throw new Error(r.error);
  return r.sesion;
}

let idAccion = 0;
const mandar = (s: Sesion, accion: Accion) => {
  const r = s.ejecutar({ id: `a${++idAccion}`, accion });
  if (!r.ok) throw new Error(`${accion.tipo}: ${r.error}`);
  return r;
};

/** Juega un turno completo: la mitad de los turnos los acierta el DJ. */
function turno(s: Sesion, acierta: boolean) {
  mandar(s, { tipo: s.partida.estado.fase === 'INICIO' ? 'empezar' : 'girar' });
  if (s.partida.estado.fase === 'TURNO') mandar(s, { tipo: 'girar' });
  mandar(s, { tipo: 'empezarPrueba' });
  mandar(s, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: acierta } });
  if (s.partida.estado.fase === 'ROBO') mandar(s, { tipo: 'nadieRoba' });
  mandar(s, { tipo: 'siguiente' });
}

const estadoDe = (p: Partida) => JSON.parse(JSON.stringify(p.estado));

describe('base de datos', () => {
  it('crea el esquema en la última versión', () => {
    const db = abrir();
    expect(versionDe(db)).toBe(VERSION_ESQUEMA);
  });
  it('abrir otra vez no repite migraciones ni pierde datos', () => {
    nueva(abrir());
    abiertas.pop()!.close();
    const db = abrir();
    expect(versionDe(db)).toBe(VERSION_ESQUEMA);
    expect(Sesion.continuar(db)).not.toBeNull();
  });
  it('se niega a abrir una base de una versión más nueva', () => {
    const db = abrir();
    db.exec(`PRAGMA user_version = ${VERSION_ESQUEMA + 1}`);
    db.close();
    expect(() => abrirBd(ruta)).toThrow(/más nueva/);
  });
  it('no llama a copiaPrevia en una base nueva', () => {
    let llamadas = 0;
    const db = abrirBd(ruta, { copiaPrevia: () => llamadas++ });
    abiertas.push(db);
    expect(llamadas).toBe(0);
  });
});

describe('sesión', () => {
  it('sin partidas guardadas, continuar devuelve null', () => {
    expect(Sesion.continuar(abrir())).toBeNull();
  });
  it('rechaza una partida inválida sin guardar nada', () => {
    const db = abrir();
    const r = Sesion.nueva(db, equipos(1), canciones(40), CONFIG_POR_DEFECTO);
    expect(r.ok).toBe(false);
    expect(Sesion.continuar(db)).toBeNull();
  });
  it('una acción duplicada (mismo id) no se aplica dos veces', () => {
    const s = nueva(abrir());
    mandar(s, { tipo: 'empezar' });
    const entrada = { id: 'girar-1', accion: { tipo: 'girar' } as const };
    const primera = s.ejecutar(entrada);
    const segunda = s.ejecutar(entrada);
    expect(primera.ok && primera.duplicada).toBe(false);
    expect(segunda.ok && segunda.duplicada).toBe(true);
    expect(s.partida.estado.fase).toBe('GIRANDO');
    expect(s.partida.pasado).toHaveLength(2);
  });
  it('el id duplicado también se detecta tras reabrir la base', () => {
    const s = nueva(abrir());
    s.ejecutar({ id: 'x1', accion: { tipo: 'empezar' } });
    abiertas.pop()!.close();
    const reabierta = Sesion.continuar(abrir())!;
    const r = reabierta.ejecutar({ id: 'x1', accion: { tipo: 'empezar' } });
    expect(r.ok && r.duplicada).toBe(true);
  });
  it('una acción rechazada no se guarda', () => {
    const db = abrir();
    const s = nueva(db);
    const r = s.ejecutar({ id: 'mala', accion: { tipo: 'siguiente' } });
    expect(r.ok).toBe(false);
    const filas = db.prepare('SELECT COUNT(*) AS n FROM acciones').get() as { n: number };
    expect(filas.n).toBe(0);
    // Y el mismo id se puede reutilizar para un intento válido.
    expect(s.ejecutar({ id: 'mala', accion: { tipo: 'empezar' } }).ok).toBe(true);
  });
  it('si falla el guardado, la memoria no cambia', () => {
    const db = abrir();
    const s = nueva(db);
    db.exec('DROP TABLE acciones');
    expect(() => s.ejecutar({ id: 'a', accion: { tipo: 'empezar' } })).toThrow();
    expect(s.partida.estado.fase).toBe('INICIO');
  });
});

describe('recuperación', () => {
  it('tras un cierre a mitad de una prueba continúa en el mismo punto', () => {
    const s = nueva(abrir());
    mandar(s, { tipo: 'empezar' });
    mandar(s, { tipo: 'girar' });
    mandar(s, { tipo: 'empezarPrueba' });
    const antes = estadoDe(s.partida);
    abiertas.pop()!.close(); // cierre inesperado: no hay ningún "guardar"

    const despues = Sesion.continuar(abrir())!;
    expect(despues.partida.estado.fase).toBe('PRUEBA');
    expect(estadoDe(despues.partida)).toEqual(antes);
    expect(despues.partidaId).toBe(s.partidaId);
  });
  it('se puede seguir jugando tras recuperar', () => {
    const s = nueva(abrir());
    turno(s, true);
    abiertas.pop()!.close();
    const despues = Sesion.continuar(abrir(), { semilla: contador() })!;
    turno(despues, false);
    expect(despues.partida.estado.turno).toBe(2);
  });
  it('deshacer también se recupera', () => {
    const s = nueva(abrir());
    mandar(s, { tipo: 'empezar' });
    mandar(s, { tipo: 'girar' });
    expect(s.ejecutar({ id: 'u1', deshacer: true }).ok).toBe(true);
    const antes = estadoDe(s.partida);
    abiertas.pop()!.close();
    const despues = Sesion.continuar(abrir())!;
    expect(despues.partida.estado.fase).toBe('TURNO');
    expect(estadoDe(despues.partida)).toEqual(antes);
  });
  it('una partida de 20 turnos interrumpida a la mitad acaba exactamente igual que sin interrupción', () => {
    const config = configCon({ rondas: 5 });
    // Cada partida usa su propio contador de semillas, que sigue contando tras reabrir.
    const semillaA = contador();
    const semillaB = contador();
    const continua = Sesion.nueva(abrir(join(carpeta, 'a.sqlite')), equipos(4), canciones(60), config, { semilla: semillaA });
    const cortada = Sesion.nueva(abrir(join(carpeta, 'b.sqlite')), equipos(4), canciones(60), config, { semilla: semillaB });
    if (!continua.ok || !cortada.ok) throw new Error('no se creó');

    const jugar = (s: Sesion, desde: number, hasta: number) => {
      for (let t = desde; t < hasta; t++) turno(s, t % 3 !== 0);
    };
    mandar(continua.sesion, { tipo: 'empezar' });
    jugar(continua.sesion, 0, 20);

    mandar(cortada.sesion, { tipo: 'empezar' });
    jugar(cortada.sesion, 0, 10);
    abiertas.splice(abiertas.length - 1, 1)[0]!.close();
    const retomada = Sesion.continuar(abrir(join(carpeta, 'b.sqlite')), { semilla: semillaB })!;
    jugar(retomada, 10, 20);

    expect(continua.sesion.partida.estado.fase).toBe('FINAL');
    expect(retomada.partida.estado.turno).toBe(20);
    expect(estadoDe(retomada.partida)).toEqual(estadoDe(continua.sesion.partida));
    // Los puntos siempre coinciden con el historial.
    const total = Object.values(marcador(retomada.partida.estado)).reduce((a, b) => a + b, 0);
    expect(total).toBe(retomada.partida.estado.historial.reduce((a, h) => a + h.puntos, 0));
  });
  it('continuar recupera la partida más reciente', () => {
    const db = abrir();
    nueva(db);
    const segunda = nueva(db);
    expect(Sesion.continuar(db)!.partidaId).toBe(segunda.partidaId);
  });
});
