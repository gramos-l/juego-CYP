import { describe, expect, it } from 'vitest';
import { CONFIG_POR_DEFECTO, azarConSemilla, crearPartida, equipoEnTurno, type Cancion, type Partida } from '../juego';
import { vistaControl, vistaJugador, vistaPantalla } from '../servidor/vistas';
import { configCon, equipos, ok, partidaEmpezada } from './ayudas';

/** Canciones con título y artista únicos y reconocibles, y años únicos. */
const cancionesMarcadas = (): Cancion[] =>
  Array.from({ length: 40 }, (_, i) => ({
    id: `id-${i}`,
    titulo: `TITULO_SECRETO_${i}_FIN`,
    artista: `ARTISTA_SECRETO_${i}_FIN`,
    anio: 1980 + i,
  }));



function empezada(config = CONFIG_POR_DEFECTO): Partida {
  const r = crearPartida(equipos(3), cancionesMarcadas(), config);
  if (!r.ok) throw new Error(r.error);
  return ok(r.partida, { tipo: 'empezar' });
}

/** Todo lo que viajaría por la red a Pantalla y a cada móvil en este estado. */
function mensajes(p: Partida): string[] {
  return [
    JSON.stringify(vistaPantalla(p.estado)),
    ...p.estado.equipos.map((e) => JSON.stringify(vistaJugador(p.estado, e.id))),
  ];
}

function sinFugas(p: Partida) {
  const c = p.estado.cancionActual;
  if (!c) return;
  for (const m of mensajes(p)) {
    expect(m, `fase ${p.estado.fase}`).not.toContain(c.titulo);
    expect(m, `fase ${p.estado.fase}`).not.toContain(c.artista);
    expect(m, `fase ${p.estado.fase}`).not.toContain(`"${c.id}"`);
    expect(m, `fase ${p.estado.fase}`).not.toContain(String(c.anio));
  }
}

describe('el secreto no viaja antes de la solución', () => {
  it('en GIRANDO, PRUEBA, ROBO y ROBANDO no aparece nada de la canción actual', () => {
    const azar = azarConSemilla(3);
    let p = ok(empezada(configCon({}, 'titulo')), { tipo: 'girar' }, azar);
    sinFugas(p); // GIRANDO
    p = ok(p, { tipo: 'empezarPrueba' });
    sinFugas(p); // PRUEBA
    p = ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: false } });
    expect(p.estado.fase).toBe('ROBO');
    sinFugas(p);
    p = ok(p, { tipo: 'robar', equipoId: equipoEnTurno(p.estado) === 'e1' ? 'e2' : 'e1' });
    expect(p.estado.fase).toBe('ROBANDO');
    sinFugas(p);
  });
  it('tampoco al pausar en mitad de una prueba', () => {
    const p = ok(ok(ok(empezada(), { tipo: 'girar' }), { tipo: 'empezarPrueba' }), { tipo: 'pausar' });
    sinFugas(p);
  });
  it('en SOLUCION sí llega la solución a todos', () => {
    let p = ok(ok(empezada(configCon({}, 'artista')), { tipo: 'girar' }), { tipo: 'empezarPrueba' });
    p = ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } });
    expect(p.estado.fase).toBe('SOLUCION');
    const c = p.estado.cancionActual!;
    for (const vista of [vistaPantalla(p.estado), vistaJugador(p.estado, 'e1')]) {
      expect(vista.solucion).toEqual({ id: c.id, titulo: c.titulo, artista: c.artista, anio: c.anio });
    }
  });
  it('en cada turno de una partida completa no hay fugas hasta la solución', () => {
    let p = empezada(configCon({ rondas: 3 }));
    const azar = azarConSemilla(11);
    while (p.estado.fase !== 'FINAL') {
      for (const accion of [{ tipo: 'girar' }, { tipo: 'empezarPrueba' }] as const) {
        p = ok(p, accion, azar);
        sinFugas(p);
      }
      p = ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: false } });
      sinFugas(p);
      if (p.estado.fase === 'ROBO') p = ok(p, { tipo: 'nadieRoba' });
      p = ok(p, { tipo: 'siguiente' });
    }
  });
  it('las vistas nunca llevan la lista completa de canciones ni las usadas', () => {
    const p = ok(empezada(), { tipo: 'girar' });
    for (const m of mensajes(p)) {
      expect(m).not.toContain('"canciones"');
      expect(m).not.toContain('"usadas"');
      expect(m).not.toContain('cancionActual');
    }
    // Solo se ven las canciones ya colocadas en las líneas (3 por equipo).
    expect((JSON.stringify(vistaPantalla(p.estado)).match(/TITULO_SECRETO_/g) ?? []).length).toBe(9);
  });
  it('el Control sí ve la canción oculta', () => {
    const p = ok(empezada(), { tipo: 'girar' });
    expect(vistaControl(p.estado, true).cancionOculta?.titulo).toBe(p.estado.cancionActual!.titulo);
  });
});

describe('vista del jugador', () => {
  it('marca el turno propio y quién puede robar', () => {
    let p = ok(ok(partidaEmpezada({ config: configCon({}, 'titulo') }), { tipo: 'girar' }), { tipo: 'empezarPrueba' });
    expect(vistaJugador(p.estado, 'e1').esMiTurno).toBe(true);
    expect(vistaJugador(p.estado, 'e2').esMiTurno).toBe(false);
    expect(vistaJugador(p.estado, 'e2').puedeRobar).toBe(false); // aún no hay robo abierto
    p = ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: false } });
    expect(vistaJugador(p.estado, 'e1').puedeRobar).toBe(false);
    expect(vistaJugador(p.estado, 'e2').puedeRobar).toBe(true);
    expect(vistaJugador(p.estado, 'e3').puedeRobar).toBe(true);
  });
  it('los puntos del marcador salen del historial', () => {
    let p = ok(ok(partidaEmpezada({ config: configCon({}, 'titulo') }), { tipo: 'girar' }), { tipo: 'empezarPrueba' });
    p = ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } });
    expect(vistaPantalla(p.estado).equipos.find((e) => e.id === 'e1')!.puntos).toBe(1);
  });
});

