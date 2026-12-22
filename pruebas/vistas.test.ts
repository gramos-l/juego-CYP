import { describe, expect, it } from 'vitest';
import { CONFIG_POR_DEFECTO, azarConSemilla, crearPartida, equipoEnTurno, porAnio, type Cancion, type Partida } from '../juego';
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
    // Al girar todavía no se enseña ninguna canción.
    expect((JSON.stringify(vistaPantalla(p.estado)).match(/TITULO_SECRETO_/g) ?? []).length).toBe(0);
  });
  it('el Control sí ve la canción oculta', () => {
    const p = ok(empezada(), { tipo: 'girar' });
    expect(vistaControl(p.estado, true).cancionOculta?.titulo).toBe(p.estado.cancionActual!.titulo);
  });
});

describe('Cronología: las tres canciones', () => {
  const enCronologia = () => ok(ok(empezada(configCon({}, 'cronologia')), { tipo: 'girar' }), { tipo: 'empezarPrueba' });

  it('antes de la prueba (GIRANDO) no viajan ni los títulos', () => {
    const p = ok(empezada(configCon({}, 'cronologia')), { tipo: 'girar' });
    for (const m of mensajes(p)) {
      for (const c of p.estado.trio) expect(m).not.toContain(c.titulo);
    }
  });
  it('durante la prueba todos ven título y artista de las tres, pero nunca el año ni un orden resuelto', () => {
    const p = enCronologia();
    for (const m of mensajes(p)) {
      for (const c of p.estado.trio) {
        expect(m).toContain(c.titulo);
        expect(m).toContain(c.artista);
        expect(m).not.toContain(String(c.anio));
      }
      expect(m).not.toContain('solucionOrden":[');
    }
    const vista = vistaPantalla(p.estado);
    expect(vista.trio?.map((c) => c.id)).toEqual(p.estado.trio.map((c) => c.id));
    expect(vista.trio?.[0]).not.toHaveProperty('anio');
  });
  it('Control ve los años del trío', () => {
    const p = enCronologia();
    expect(vistaControl(p.estado, false).trioOculto?.map((c) => c.anio)).toEqual(p.estado.trio.map((c) => c.anio));
  });
  it('en la solución todos ven las tres con su año y en orden', () => {
    let p = enCronologia();
    p = ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } });
    expect(p.estado.fase).toBe('SOLUCION');
    const esperado = porAnio(p.estado.trio).map((c) => c.id);
    expect(vistaPantalla(p.estado).solucionOrden?.map((c) => c.id)).toEqual(esperado);
    expect(vistaJugador(p.estado, 'e1').solucionOrden?.every((c) => typeof c.anio === 'number')).toBe(true);
  });
  it('en las demás pruebas no hay trío', () => {
    const p = ok(ok(empezada(configCon({}, 'artista')), { tipo: 'girar' }), { tipo: 'empezarPrueba' });
    expect(vistaPantalla(p.estado).trio).toBeNull();
    expect(vistaControl(p.estado, false).trioOculto).toBeNull();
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

