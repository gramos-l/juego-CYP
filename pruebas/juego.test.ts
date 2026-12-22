import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CONFIG_POR_DEFECTO, decadaDe, equipoEnTurno, marcador, porAnio, type Config, type Prueba } from '../juego';
import { abrirBd } from '../servidor/bd';
import { Juego, type Intento } from '../servidor/juego';
import { Sesion } from '../servidor/sesion';
import { canciones, configCon, entrar, equipos } from './ayudas';

let carpeta: string;
let ruta: string;
const abiertas: DatabaseSync[] = [];
let hora = 1_000_000;
const ahora = () => hora;

beforeEach(() => {
  carpeta = mkdtempSync(join(tmpdir(), 'ruleta-juego-'));
  ruta = join(carpeta, 'ruleta.sqlite');
  hora = 1_000_000;
});
afterEach(() => {
  for (const db of abiertas.splice(0)) if (db.isOpen) db.close();
  rmSync(carpeta, { recursive: true, force: true });
});

let contador = 0;
const idx = () => `id${++contador}`;

/** Una partida con 3 equipos y un móvil por equipo (m1 -> e1, m2 -> e2, m3 -> e3), ya empezada. */
function montar(config: Config = CONFIG_POR_DEFECTO) {
  const db = abrirBd(ruta);
  abiertas.push(db);
  let n = 0;
  const r = Sesion.nueva(db, equipos(3), canciones(60), config, { semilla: () => ++n, codigo: () => 'ABCD' });
  if (!r.ok) throw new Error(r.error);
  const juego = new Juego({ db, sesion: r.sesion, ahora });
  for (const [i, e] of ['e1', 'e2', 'e3'].entries()) entrar(juego.sala, `movil-000${i + 1}`, `Jugador ${i + 1}`, e);
  const control = (accion: Parameters<Juego['desdeControl']>[1]) => {
    const s = juego.desdeControl(idx(), accion);
    if (!s.ok) throw new Error(`${accion.tipo}: ${s.error}`);
  };
  control({ tipo: 'empezar' });
  return { db, juego, control };
}
const M = { e1: 'movil-0001', e2: 'movil-0002', e3: 'movil-0003' } as const;
const intentar = (j: Juego, movil: string, intento: Intento) => j.intentar(movil, idx(), intento);

/** Lleva la partida a PRUEBA con la prueba pedida. */
function enPrueba(prueba: Prueba, config?: Config) {
  // Los tests del reloj comprueban la mecánica, no los segundos por defecto: se fijan en 15 para no depender de ellos.
  const fija = configCon({}, prueba);
  fija.pruebas.decada.segundos = 15;
  const m = montar(config ?? fija);
  expect(intentar(m.juego, M.e1, { tipo: 'girar' }).ok).toBe(true);
  m.control({ tipo: 'empezarPrueba' });
  return m;
}

describe('permisos de los móviles', () => {
  it('solo el equipo en turno puede girar, y cuenta la primera pulsación', () => {
    const { juego } = montar();
    const ajeno = intentar(juego, M.e2, { tipo: 'girar' });
    expect(!ajeno.ok && ajeno.error).toMatch(/turno/);
    expect(intentar(juego, M.e1, { tipo: 'girar' }).ok).toBe(true);
    // Una segunda pulsación de otro miembro del equipo llega tarde: la fase ya cambió.
    expect(intentar(juego, M.e1, { tipo: 'girar' }).ok).toBe(false);
    expect(juego.partida.estado.fase).toBe('GIRANDO');
  });
  it('un móvil desconocido no puede hacer nada', () => {
    const { juego } = montar();
    expect(intentar(juego, 'movil-9999', { tipo: 'girar' }).ok).toBe(false);
    expect(juego.mensajeJugador('movil-9999')).toBeNull();
  });
  it('la misma pulsación repetida (mismo id) no se cuenta dos veces', () => {
    const { juego } = montar();
    const a = juego.intentar(M.e1, 'pulsacion-1', { tipo: 'girar' });
    const b = juego.intentar(M.e1, 'pulsacion-1', { tipo: 'girar' });
    expect(a.ok && a.duplicada).toBe(false);
    expect(b.ok && b.duplicada).toBe(true);
  });
  it('un móvil no puede gastar el id de acción de otro', () => {
    const { juego } = montar();
    juego.intentar(M.e2, 'x', { tipo: 'girar' }); // rechazada por turno, no registra nada
    const r = juego.intentar(M.e1, 'x', { tipo: 'girar' });
    expect(r.ok && r.duplicada).toBe(false);
  });
  it('el DJ valida: un móvil no puede mandar una respuesta de DJ', () => {
    const { juego } = enPrueba('artista');
    const r = intentar(juego, M.e1, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } });
    expect(!r.ok && r.error).toMatch(/no permitida/);
    expect(juego.partida.estado.fase).toBe('PRUEBA');
  });
  it('un móvil no puede responder por otro equipo', () => {
    const { juego } = enPrueba('decada');
    const decada = decadaDe(juego.partida.estado.cancionActual!.anio);
    const r = intentar(juego, M.e2, { tipo: 'responder', respuesta: { tipo: 'decada', decada } });
    expect(r.ok).toBe(false);
    expect(marcador(juego.partida.estado)).toEqual({ e1: 0, e2: 0, e3: 0 });
  });
  it('un móvil no puede robar ni responder fuera de fase', () => {
    const { juego } = montar();
    expect(intentar(juego, M.e2, { tipo: 'robar' }).ok).toBe(false);
    expect(intentar(juego, M.e1, { tipo: 'responder', respuesta: { tipo: 'decada', decada: 1980 } }).ok).toBe(false);
    expect(intentar(juego, M.e1, { tipo: 'responderRobo', respuesta: { tipo: 'decada', decada: 1980 } }).ok).toBe(false);
  });
});

describe('responder desde el móvil', () => {
  it('década correcta: puntúa para su equipo', () => {
    const { juego } = enPrueba('decada');
    const decada = decadaDe(juego.partida.estado.cancionActual!.anio);
    expect(intentar(juego, M.e1, { tipo: 'responder', respuesta: { tipo: 'decada', decada } }).ok).toBe(true);
    expect(marcador(juego.partida.estado).e1).toBe(1);
    expect(juego.partida.estado.fase).toBe('SOLUCION');
  });
  it('cronología: ordenar bien las tres canciones suma los puntos', () => {
    const { juego } = enPrueba('cronologia');
    const ids = porAnio(juego.partida.estado.trio).map((c) => c.id);
    expect(intentar(juego, M.e1, { tipo: 'responder', respuesta: { tipo: 'orden', ids } }).ok).toBe(true);
    expect(marcador(juego.partida.estado).e1).toBe(2);
  });
  it('cronología: un orden equivocado no suma y abre el robo', () => {
    const { juego } = enPrueba('cronologia');
    const ids = porAnio(juego.partida.estado.trio).map((c) => c.id).reverse();
    expect(intentar(juego, M.e1, { tipo: 'responder', respuesta: { tipo: 'orden', ids } }).ok).toBe(true);
    expect(marcador(juego.partida.estado).e1).toBe(0);
    expect(juego.partida.estado.fase).toBe('ROBO');
  });
  it('la primera respuesta confirmada es la que cuenta', () => {
    const { juego } = enPrueba('decada');
    const buena = decadaDe(juego.partida.estado.cancionActual!.anio);
    expect(intentar(juego, M.e1, { tipo: 'responder', respuesta: { tipo: 'decada', decada: buena + 10 } }).ok).toBe(true);
    // Un compañero llega después con la correcta: ya no cuenta.
    expect(intentar(juego, M.e1, { tipo: 'responder', respuesta: { tipo: 'decada', decada: buena } }).ok).toBe(false);
    expect(marcador(juego.partida.estado).e1).toBe(0);
  });
});

describe('robo desde el móvil', () => {
  function falloPorDecada() {
    const m = enPrueba('decada');
    const decada = decadaDe(m.juego.partida.estado.cancionActual!.anio);
    expect(intentar(m.juego, M.e1, { tipo: 'responder', respuesta: { tipo: 'decada', decada: decada + 10 } }).ok).toBe(true);
    expect(m.juego.partida.estado.fase).toBe('ROBO');
    return { ...m, decada };
  }
  it('el primero que pulsa se lo lleva y los demás llegan tarde', () => {
    const { juego } = falloPorDecada();
    expect(intentar(juego, M.e3, { tipo: 'robar' }).ok).toBe(true);
    expect(intentar(juego, M.e2, { tipo: 'robar' }).ok).toBe(false);
    expect(juego.partida.estado.ladronId).toBe('e3');
  });
  it('el equipo que falló no puede robar su propia canción', () => {
    const { juego } = falloPorDecada();
    expect(intentar(juego, M.e1, { tipo: 'robar' }).ok).toBe(false);
  });
  it('solo el ladrón responde, y acertando gana el punto de robo', () => {
    const { juego, decada } = falloPorDecada();
    intentar(juego, M.e3, { tipo: 'robar' });
    expect(intentar(juego, M.e2, { tipo: 'responderRobo', respuesta: { tipo: 'decada', decada } }).ok).toBe(false);
    expect(intentar(juego, M.e3, { tipo: 'responderRobo', respuesta: { tipo: 'decada', decada } }).ok).toBe(true);
    expect(marcador(juego.partida.estado)).toEqual({ e1: 0, e2: 0, e3: 1 });
  });
});

describe('reloj', () => {
  it('arranca al empezar la prueba con los segundos de esa prueba', () => {
    const { juego } = enPrueba('decada');
    expect(juego.mensajePantalla().reloj).toEqual({ estado: 'corriendo', restanteMs: 15_000 });
    hora += 5_000;
    expect(juego.mensajePantalla().reloj.restanteMs).toBe(10_000);
  });
  it('al llegar a cero los móviles se bloquean pero el DJ aún puede validar', () => {
    const { juego, control } = enPrueba('decada');
    hora += 15_000;
    const decada = decadaDe(juego.partida.estado.cancionActual!.anio);
    const r = intentar(juego, M.e1, { tipo: 'responder', respuesta: { tipo: 'decada', decada } });
    expect(!r.ok && r.error).toMatch(/tiempo/);
    expect(juego.partida.estado.fase).toBe('PRUEBA');
    control({ tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } }); // respuesta oral aceptada
    expect(marcador(juego.partida.estado).e1).toBe(1);
  });
  it('+10 segundos reabre las respuestas de los móviles aunque ya se hubiera agotado', () => {
    const { juego } = enPrueba('decada');
    hora += 16_000;
    const decada = decadaDe(juego.partida.estado.cancionActual!.anio);
    expect(intentar(juego, M.e1, { tipo: 'responder', respuesta: { tipo: 'decada', decada } }).ok).toBe(false);
    juego.sumarTiempo();
    expect(juego.mensajePantalla().reloj.restanteMs).toBe(10_000);
    expect(intentar(juego, M.e1, { tipo: 'responder', respuesta: { tipo: 'decada', decada } }).ok).toBe(true);
  });
  it('la pausa congela el reloj y bloquea a los móviles; reanudar sigue donde estaba', () => {
    const { juego, control } = enPrueba('decada');
    hora += 5_000;
    control({ tipo: 'pausar' });
    hora += 60_000;
    expect(juego.mensajePantalla().reloj).toEqual({ estado: 'pausado', restanteMs: 10_000 });
    const decada = decadaDe(juego.partida.estado.cancionActual!.anio);
    expect(intentar(juego, M.e1, { tipo: 'responder', respuesta: { tipo: 'decada', decada } }).ok).toBe(false);
    control({ tipo: 'reanudar' });
    hora += 4_000;
    expect(juego.mensajePantalla().reloj.restanteMs).toBe(6_000);
  });
  it('el robo tiene su propio reloj (10 s) y se para en la solución', () => {
    const { juego, control } = enPrueba('decada');
    control({ tipo: 'responder', respuesta: { tipo: 'dj', acierto: false } });
    expect(juego.mensajePantalla().reloj.estado).toBe('parado'); // ROBO: se espera a que alguien pulse
    intentar(juego, M.e2, { tipo: 'robar' });
    expect(juego.mensajePantalla().reloj).toEqual({ estado: 'corriendo', restanteMs: 10_000 });
    control({ tipo: 'responderRobo', respuesta: { tipo: 'dj', acierto: false } });
    expect(juego.mensajePantalla().reloj.estado).toBe('parado');
  });
  it('tras recuperar una prueba en curso el reloj queda en pausa y el DJ lo reanuda', () => {
    const { db, juego } = enPrueba('decada');
    hora += 3_000;
    const sesion = Sesion.continuar(db)!;
    const recuperado = new Juego({ db, sesion, ahora });
    expect(recuperado.partida.estado.fase).toBe('PRUEBA');
    expect(recuperado.mensajePantalla().reloj).toEqual({ estado: 'pausado', restanteMs: 15_000 });
    recuperado.reanudarReloj();
    hora += 1_000;
    expect(recuperado.mensajePantalla().reloj).toEqual({ estado: 'corriendo', restanteMs: 14_000 });
    expect(juego).toBeDefined();
  });
});

describe('mensajes y avisos', () => {
  it('los mensajes de Pantalla y móvil no llevan la canción oculta; el de Control sí', () => {
    const { juego } = enPrueba('titulo');
    const c = juego.partida.estado.cancionActual!;
    for (const m of [juego.mensajePantalla(), juego.mensajeJugador(M.e2)!]) {
      expect(JSON.stringify(m)).not.toContain(c.titulo);
    }
    expect(juego.mensajeControl().cancionOculta?.titulo).toBe(c.titulo);
  });
  it('Pantalla y móviles ven nombre y equipo de cada persona, nunca su identificador privado', () => {
    const { juego } = montar();
    for (const m of [juego.mensajePantalla(), juego.mensajeJugador(M.e1)!]) {
      expect(m.jugadores).toEqual([
        { nombre: 'Jugador 1', equipoId: 'e1', conMovil: true, fotoUrl: null },
        { nombre: 'Jugador 2', equipoId: 'e2', conMovil: true, fotoUrl: null },
        { nombre: 'Jugador 3', equipoId: 'e3', conMovil: true, fotoUrl: null },
      ]);
      const texto = JSON.stringify(m);
      for (const privado of Object.values(M)) expect(texto).not.toContain(privado);
    }
  });
  it('Control recibe la lista de jugadores y el código de sala', () => {
    const { juego } = montar();
    const m = juego.mensajeControl();
    expect(m.codigo).toBe('ABCD');
    expect(m.jugadores.map((j) => j.nombre)).toEqual(['Jugador 1', 'Jugador 2', 'Jugador 3']);
  });
  it('avisa a los suscriptores en cada cambio y deja de avisar al darse de baja', () => {
    const { juego, control } = montar();
    let avisos = 0;
    const baja = juego.suscribir(() => avisos++);
    control({ tipo: 'girar' });
    juego.cambiarSala((s) => entrar(s, 'movil-0004', 'Nuevo', 'e1'));
    juego.sumarTiempo();
    expect(avisos).toBe(3);
    baja();
    control({ tipo: 'empezarPrueba' });
    expect(avisos).toBe(3);
  });
  it('una acción rechazada no avisa ni cambia nada', () => {
    const { juego } = montar();
    let avisos = 0;
    juego.suscribir(() => avisos++);
    expect(juego.desdeControl(idx(), { tipo: 'siguiente' }).ok).toBe(false);
    expect(avisos).toBe(0);
  });
  it('deshacer desde Control vuelve atrás y reajusta el reloj', () => {
    const { juego, control } = enPrueba('decada');
    control({ tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } });
    expect(juego.mensajePantalla().reloj.estado).toBe('parado');
    expect(juego.deshacerDesdeControl(idx()).ok).toBe(true);
    expect(juego.partida.estado.fase).toBe('PRUEBA');
    expect(juego.mensajePantalla().reloj.estado).toBe('corriendo');
    expect(equipoEnTurno(juego.partida.estado)).toBe('e1');
  });
});

describe('canción para la boda', () => {
  /** Juega 1 ronda con 3 equipos: acierta solo el primero, así que gana el e1. */
  function hastaElFinal() {
    const m = montar(configCon({ rondas: 1 }, 'continua'));
    for (let guardia = 0; m.juego.partida.estado.fase !== 'FINAL' && guardia < 40; guardia++) {
      const e = m.juego.partida.estado;
      const primero = equipoEnTurno(e) === 'e1';
      if (e.fase === 'TURNO') m.control({ tipo: 'girar' });
      else if (e.fase === 'GIRANDO') m.control({ tipo: 'empezarPrueba' });
      else if (e.fase === 'PRUEBA') m.control({ tipo: 'responder', respuesta: { tipo: 'dj', acierto: primero } });
      else if (e.fase === 'ROBO') m.control({ tipo: 'nadieRoba' });
      else if (e.fase === 'SOLUCION') m.control({ tipo: 'siguiente' });
    }
    expect(m.juego.partida.estado.fase).toBe('FINAL');
    return m;
  }

  it('solo puede elegir quien está en el equipo ganador, y solo al final', () => {
    const { juego } = montar();
    expect(juego.proponerBoda(M.e1, 'A', 'B').ok).toBe(false); // todavía no ha terminado
    expect(juego.mensajeJugador(M.e1)?.puedeProponerBoda).toBe(false);
  });
  it('el ganador propone, cambia su canción y el perdedor no puede', () => {
    const { juego } = hastaElFinal();
    expect(juego.partida.estado.ganadores).toEqual(['e1']);
    expect(juego.mensajeJugador(M.e1)?.puedeProponerBoda).toBe(true);
    expect(juego.proponerBoda(M.e1, 'Perfect', 'Ed Sheeran').ok).toBe(true);
    expect(juego.mensajeJugador(M.e1)?.miCancionBoda).toEqual({ titulo: 'Perfect', artista: 'Ed Sheeran' });
    expect(juego.proponerBoda(M.e1, 'Hallelujah', 'Jeff Buckley').ok).toBe(true);
    expect(juego.boda.contar()).toBe(1);
    const perdedor = juego.proponerBoda(M.e2, 'X', 'Y');
    expect(perdedor.ok).toBe(false);
    expect(juego.mensajeJugador(M.e2)?.puedeProponerBoda).toBe(false);
    expect(juego.proponerBoda('movil-9999', 'X', 'Y').ok).toBe(false);
  });
});
