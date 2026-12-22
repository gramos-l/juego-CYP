import { describe, expect, it } from 'vitest';
import {
  CONFIG_POR_DEFECTO,
  aplicar,
  azarConSemilla,
  crearPartida,
  decadaDe,
  deshacer,
  equipoEnTurno,
  huecoCorrecto,
  marcador,
  puntosDe,
  rondaActual,
  type Estado,
  type Partida,
} from '../juego';
import { canciones, configCon, enPrueba, equipos, ok, partidaEmpezada } from './ayudas';

const azar = azarConSemilla(7);

/** Hueco correcto e incorrecto para la canción actual, según la línea del equipo en turno. */
function huecos(estado: Estado): { bueno: number; malo: number } {
  const linea = estado.lineas[equipoEnTurno(estado) as string] ?? [];
  const anio = estado.cancionActual?.anio as number;
  const indices = Array.from({ length: linea.length + 1 }, (_, i) => i);
  return {
    bueno: indices.find((i) => huecoCorrecto(linea, i, anio)) as number,
    malo: indices.find((i) => !huecoCorrecto(linea, i, anio)) as number,
  };
}

/** Avanza turnos fallando siempre, sin robo, hasta el final. */
function jugarHastaElFinal(partida: Partida): Partida {
  let p = partida;
  while (p.estado.fase !== 'FINAL') {
    p = ok(ok(ok(p, { tipo: 'girar' }, azar), { tipo: 'empezarPrueba' }), { tipo: 'tiempoAgotado' });
    if (p.estado.fase === 'ROBO') p = ok(p, { tipo: 'nadieRoba' });
    p = ok(p, { tipo: 'siguiente' });
  }
  return p;
}

describe('crearPartida', () => {
  it('crea una partida en INICIO con el orden de turnos de todas las rondas', () => {
    const r = crearPartida(equipos(3), canciones(40), configCon({ rondas: 2 }));
    expect(r.ok && r.partida.estado.fase).toBe('INICIO');
    expect(r.ok && r.partida.estado.ordenTurnos).toEqual(['e1', 'e2', 'e3', 'e1', 'e2', 'e3']);
  });
  it('rechaza menos de 2 y más de 8 equipos', () => {
    expect(crearPartida(equipos(1), canciones(40), CONFIG_POR_DEFECTO).ok).toBe(false);
    expect(crearPartida(equipos(9), canciones(60), CONFIG_POR_DEFECTO).ok).toBe(false);
    expect(crearPartida(equipos(8), canciones(60), CONFIG_POR_DEFECTO).ok).toBe(true);
  });
  it('rechaza rondas fuera de 1..30', () => {
    expect(crearPartida(equipos(2), canciones(40), configCon({ rondas: 0 })).ok).toBe(false);
    expect(crearPartida(equipos(2), canciones(40), configCon({ rondas: 31 })).ok).toBe(false);
    expect(crearPartida(equipos(2), canciones(40), configCon({ rondas: 30 })).ok).toBe(true);
  });
  it('exige al menos una prueba activa', () => {
    const config = configCon();
    for (const p of Object.values(config.pruebas)) p.activa = false;
    expect(crearPartida(equipos(2), canciones(40), config).ok).toBe(false);
  });
  it('exige canciones suficientes para repartir 3 por equipo y jugar', () => {
    expect(crearPartida(equipos(4), canciones(12), CONFIG_POR_DEFECTO).ok).toBe(false);
    expect(crearPartida(equipos(4), canciones(13), CONFIG_POR_DEFECTO).ok).toBe(true);
  });
  it('rechaza ids duplicados de equipos y de canciones', () => {
    const duplicados = [{ id: 'x', nombre: 'A' }, { id: 'x', nombre: 'B' }];
    expect(crearPartida(duplicados, canciones(40), CONFIG_POR_DEFECTO).ok).toBe(false);
    expect(crearPartida(equipos(2), [...canciones(40), canciones(1)[0]!], CONFIG_POR_DEFECTO).ok).toBe(false);
  });
});

describe('empezar', () => {
  it('reparte 3 canciones distintas y ordenadas a cada equipo', () => {
    const { estado } = partidaEmpezada({ equipos: 4 });
    expect(estado.fase).toBe('TURNO');
    const ids = Object.values(estado.lineas).flatMap((l) => l.map((c) => c.id));
    expect(ids).toHaveLength(12);
    expect(new Set(ids).size).toBe(12);
    for (const linea of Object.values(estado.lineas)) {
      expect(linea.map((c) => c.anio)).toEqual([...linea.map((c) => c.anio)].sort((a, b) => a - b));
    }
    expect([...estado.usadas].sort()).toEqual([...ids].sort());
  });
  it('solo se puede empezar una vez', () => {
    expect(aplicar(partidaEmpezada(), { tipo: 'empezar' }, azar).ok).toBe(false);
  });
});

describe('máquina de estados', () => {
  it('rechaza acciones fuera de su fase', () => {
    const p = partidaEmpezada();
    for (const accion of [
      { tipo: 'empezarPrueba' },
      { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } },
      { tipo: 'robar', equipoId: 'e2' },
      { tipo: 'nadieRoba' },
      { tipo: 'siguiente' },
      { tipo: 'cambiarCancion' },
    ] as const) {
      expect(aplicar(p, accion, azar).ok, accion.tipo).toBe(false);
    }
  });
  it('girar elige una prueba activa y una canción que no está en ninguna línea', () => {
    const p = ok(partidaEmpezada(), { tipo: 'girar' }, azar);
    expect(p.estado.fase).toBe('GIRANDO');
    expect(p.estado.prueba).not.toBeNull();
    const enLineas = Object.values(p.estado.lineas).flat().map((c) => c.id);
    expect(enLineas).not.toContain(p.estado.cancionActual?.id);
  });
  it('solo sale una prueba activa', () => {
    const config = configCon({}, 'decada');
    for (let semilla = 1; semilla <= 20; semilla++) {
      const p = ok(partidaEmpezada({ config }), { tipo: 'girar' }, azarConSemilla(semilla));
      expect(p.estado.prueba).toBe('decada');
    }
  });
  it('no repite canciones entre turnos', () => {
    let p = partidaEmpezada({ canciones: 30 });
    const vistas = new Set<string>();
    for (let i = 0; i < 6; i++) {
      p = ok(ok(ok(p, { tipo: 'girar' }, azar), { tipo: 'empezarPrueba' }), { tipo: 'tiempoAgotado' });
      if (p.estado.fase === 'ROBO') p = ok(p, { tipo: 'nadieRoba' });
      expect(vistas.has(p.estado.cancionActual!.id)).toBe(false);
      vistas.add(p.estado.cancionActual!.id);
      p = ok(p, { tipo: 'siguiente' });
    }
  });
});

describe('cronología', () => {
  const config = configCon({}, 'cronologia');

  it('acierto: suma los puntos y la canción entra en la línea en su hueco', () => {
    const p = enPrueba({ config });
    const { bueno } = huecos(p.estado);
    const equipo = equipoEnTurno(p.estado) as string;
    const cancion = p.estado.cancionActual!;
    const r = ok(p, { tipo: 'responder', respuesta: { tipo: 'hueco', indice: bueno } });
    expect(r.estado.fase).toBe('SOLUCION');
    expect(r.estado.resultado).toBe('acierto');
    expect(puntosDe(r.estado, equipo)).toBe(2);
    expect(r.estado.lineas[equipo]).toHaveLength(4);
    expect(r.estado.lineas[equipo]![bueno]!.id).toBe(cancion.id);
  });
  it('fallo: 0 puntos, la línea no cambia y pasa a ROBO', () => {
    const p = enPrueba({ config });
    const { malo } = huecos(p.estado);
    const equipo = equipoEnTurno(p.estado) as string;
    const r = ok(p, { tipo: 'responder', respuesta: { tipo: 'hueco', indice: malo } });
    expect(r.estado.fase).toBe('ROBO');
    expect(puntosDe(r.estado, equipo)).toBe(0);
    expect(r.estado.lineas[equipo]).toHaveLength(3);
  });
  it('rechaza una respuesta de década en una prueba de cronología', () => {
    const p = enPrueba({ config });
    expect(aplicar(p, { tipo: 'responder', respuesta: { tipo: 'decada', decada: 1980 } }, azar).ok).toBe(false);
  });
  it('el DJ puede validar de palabra y la canción entra ordenada', () => {
    const p = enPrueba({ config });
    const equipo = equipoEnTurno(p.estado) as string;
    const r = ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } });
    const anios = r.estado.lineas[equipo]!.map((c) => c.anio);
    expect(anios).toEqual([...anios].sort((a, b) => a - b));
    expect(anios).toHaveLength(4);
  });
});

describe('década', () => {
  const config = configCon({}, 'decada');

  it('acierto con la década correcta', () => {
    const p = enPrueba({ config });
    const decada = decadaDe(p.estado.cancionActual!.anio);
    const r = ok(p, { tipo: 'responder', respuesta: { tipo: 'decada', decada } });
    expect(r.estado.resultado).toBe('acierto');
    expect(puntosDe(r.estado, equipoEnTurno(p.estado) as string)).toBe(1);
  });
  it('fallo con otra década', () => {
    const p = enPrueba({ config });
    const decada = decadaDe(p.estado.cancionActual!.anio) + 10;
    const r = ok(p, { tipo: 'responder', respuesta: { tipo: 'decada', decada } });
    expect(r.estado.resultado).toBe('fallo');
  });
  it('rechaza un hueco en una prueba de década', () => {
    const p = enPrueba({ config });
    expect(aplicar(p, { tipo: 'responder', respuesta: { tipo: 'hueco', indice: 0 } }, azar).ok).toBe(false);
  });
});

describe('pruebas validadas por el DJ', () => {
  it.each(['artista', 'titulo', 'continua'] as const)('%s: acierto y fallo según el DJ', (prueba) => {
    const config = configCon({}, prueba);
    const puntos = config.pruebas[prueba].puntos;
    const acierto = ok(enPrueba({ config }), { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } });
    expect(puntosDe(acierto.estado, equipoEnTurno(acierto.estado) as string)).toBe(puntos);
    const fallo = ok(enPrueba({ config }), { tipo: 'responder', respuesta: { tipo: 'dj', acierto: false } });
    expect(puntosDe(fallo.estado, equipoEnTurno(fallo.estado) as string)).toBe(0);
  });
  it('rechaza respuestas automáticas en pruebas del DJ', () => {
    const p = enPrueba({ config: configCon({}, 'artista') });
    expect(aplicar(p, { tipo: 'responder', respuesta: { tipo: 'decada', decada: 1980 } }, azar).ok).toBe(false);
    expect(aplicar(p, { tipo: 'responder', respuesta: { tipo: 'hueco', indice: 0 } }, azar).ok).toBe(false);
  });
});

describe('tiempo agotado', () => {
  it('cuenta como fallo', () => {
    const r = ok(enPrueba(), { tipo: 'tiempoAgotado' });
    expect(r.estado.resultado).toBe('fallo');
    expect(r.estado.fase).toBe('ROBO');
  });
  it('sin robo activo va directo a la solución', () => {
    const r = ok(enPrueba({ config: configCon({ robo: false }) }), { tipo: 'tiempoAgotado' });
    expect(r.estado.fase).toBe('SOLUCION');
  });
  it('el motor no bloquea al DJ: puede validar sin que se haya llamado a tiempoAgotado', () => {
    // El bloqueo de los móviles al llegar a cero es cosa del servidor; el motor solo recibe
    // `tiempoAgotado` si el DJ no acepta una respuesta oral.
    const p = enPrueba({ config: configCon({}, 'artista') });
    expect(ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } }).estado.resultado).toBe('acierto');
  });
});

describe('robo', () => {
  const fallada = () => ok(enPrueba({ config: configCon({}, 'titulo') }), { tipo: 'responder', respuesta: { tipo: 'dj', acierto: false } });

  it('la primera pulsación se lo lleva y las siguientes se rechazan', () => {
    const p = ok(fallada(), { tipo: 'robar', equipoId: 'e3' });
    expect(p.estado.fase).toBe('ROBANDO');
    expect(p.estado.ladronId).toBe('e3');
    expect(aplicar(p, { tipo: 'robar', equipoId: 'e2' }, azar).ok).toBe(false);
  });
  it('el equipo en turno no puede robar', () => {
    const p = fallada();
    expect(aplicar(p, { tipo: 'robar', equipoId: equipoEnTurno(p.estado) as string }, azar).ok).toBe(false);
  });
  it('un equipo que no existe no puede robar', () => {
    expect(aplicar(fallada(), { tipo: 'robar', equipoId: 'zzz' }, azar).ok).toBe(false);
  });
  it('acierto del robo: 1 punto al ladrón y 0 al equipo en turno', () => {
    const p = ok(ok(fallada(), { tipo: 'robar', equipoId: 'e3' }), { tipo: 'responderRobo', respuesta: { tipo: 'dj', acierto: true } });
    expect(p.estado.fase).toBe('SOLUCION');
    expect(p.estado.resultado).toBe('robo');
    expect(marcador(p.estado)).toEqual({ e1: 0, e2: 0, e3: 1 });
  });
  it('fallo del robo: nadie puntúa y no hay segundo intento', () => {
    const p = ok(ok(fallada(), { tipo: 'robar', equipoId: 'e2' }), { tipo: 'responderRobo', respuesta: { tipo: 'dj', acierto: false } });
    expect(p.estado.resultado).toBe('robo-fallido');
    expect(marcador(p.estado)).toEqual({ e1: 0, e2: 0, e3: 0 });
    expect(aplicar(p, { tipo: 'robar', equipoId: 'e3' }, azar).ok).toBe(false);
  });
  it('tiempo agotado mientras se roba es un robo fallido', () => {
    const p = ok(ok(fallada(), { tipo: 'robar', equipoId: 'e2' }), { tipo: 'tiempoAgotado' });
    expect(p.estado.resultado).toBe('robo-fallido');
  });
  it('si nadie roba pasa a la solución', () => {
    expect(ok(fallada(), { tipo: 'nadieRoba' }).estado.resultado).toBe('nadie-roba');
  });
  it('robar la cronología solo da el punto: la canción no entra en ninguna línea', () => {
    const base = enPrueba({ config: configCon({}, 'cronologia') });
    const { bueno, malo } = huecos(base.estado);
    const turno = equipoEnTurno(base.estado) as string;
    const antes = JSON.stringify(base.estado.lineas);
    const fallo = ok(base, { tipo: 'responder', respuesta: { tipo: 'hueco', indice: malo } });
    const robo = ok(ok(fallo, { tipo: 'robar', equipoId: turno === 'e1' ? 'e2' : 'e1' }), {
      tipo: 'responderRobo',
      respuesta: { tipo: 'hueco', indice: bueno },
    });
    expect(robo.estado.resultado).toBe('robo');
    expect(JSON.stringify(robo.estado.lineas)).toBe(antes);
  });
  it('respeta los puntos de robo configurados', () => {
    const config = configCon({ puntosRobo: 3 }, 'titulo');
    const p = ok(enPrueba({ config }), { tipo: 'responder', respuesta: { tipo: 'dj', acierto: false } });
    const r = ok(ok(p, { tipo: 'robar', equipoId: 'e2' }), { tipo: 'responderRobo', respuesta: { tipo: 'dj', acierto: true } });
    expect(puntosDe(r.estado, 'e2')).toBe(3);
  });
});

describe('cambiar de canción', () => {
  it('cambia la canción sin penalización y libera la anterior', () => {
    const p = ok(partidaEmpezada(), { tipo: 'girar' }, azar);
    const antes = p.estado.cancionActual!;
    const r = ok(p, { tipo: 'cambiarCancion' }, azarConSemilla(99));
    expect(r.estado.cancionActual!.id).not.toBe(antes.id);
    expect(r.estado.usadas).not.toContain(antes.id);
    expect(r.estado.usadas).toContain(r.estado.cancionActual!.id);
    expect(r.estado.historial).toEqual([]);
    expect(r.estado.prueba).toBe(p.estado.prueba);
  });
  it('funciona también durante la prueba', () => {
    expect(ok(enPrueba(), { tipo: 'cambiarCancion' }).estado.fase).toBe('PRUEBA');
  });
});

describe('fin de canciones', () => {
  it('vuelve a barajar las que no están en una línea', () => {
    // 2 equipos: 6 canciones en líneas y 2 libres.
    let p = partidaEmpezada({ equipos: 2, canciones: 8, config: configCon({ rondas: 3 }, 'artista') });
    const vistas: string[] = [];
    for (let turno = 0; turno < 3; turno++) {
      p = ok(ok(p, { tipo: 'girar' }, azarConSemilla(turno + 1)), { tipo: 'empezarPrueba' });
      vistas.push(p.estado.cancionActual!.id);
      p = ok(ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: false } }), { tipo: 'nadieRoba' });
      p = ok(p, { tipo: 'siguiente' });
    }
    expect(p.estado.rebarajadas).toBe(1);
    const enLineas = new Set(Object.values(p.estado.lineas).flat().map((c) => c.id));
    expect(vistas.some((id) => enLineas.has(id))).toBe(false);
  });
  it('avisa si no queda ninguna canción libre', () => {
    // Todas las canciones menos una están en líneas (2 equipos, 7 canciones) y la cronología las va ocupando.
    let p = partidaEmpezada({ equipos: 2, canciones: 7, config: configCon({ rondas: 2 }, 'cronologia') });
    p = ok(ok(p, { tipo: 'girar' }), { tipo: 'empezarPrueba' });
    p = ok(ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } }), { tipo: 'siguiente' });
    const r = aplicar(p, { tipo: 'girar' }, azar);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/canciones/);
  });
});

describe('turnos, rondas y final', () => {
  it('cada equipo juega una vez por ronda, en orden', () => {
    let p = partidaEmpezada({ equipos: 3, config: configCon({ rondas: 2 }) });
    const orden: string[] = [];
    const rondas: number[] = [];
    while (p.estado.fase !== 'FINAL') {
      orden.push(equipoEnTurno(p.estado) as string);
      rondas.push(rondaActual(p.estado));
      p = ok(ok(ok(p, { tipo: 'girar' }, azar), { tipo: 'empezarPrueba' }), { tipo: 'tiempoAgotado' });
      if (p.estado.fase === 'ROBO') p = ok(p, { tipo: 'nadieRoba' });
      p = ok(p, { tipo: 'siguiente' });
    }
    expect(orden).toEqual(['e1', 'e2', 'e3', 'e1', 'e2', 'e3']);
    expect(rondas).toEqual([1, 1, 1, 2, 2, 2]);
  });
  it('la partida de 1 ronda y 2 equipos termina tras 2 turnos', () => {
    const p = jugarHastaElFinal(partidaEmpezada({ equipos: 2, config: configCon({ rondas: 1 }) }));
    expect(p.estado.fase).toBe('FINAL');
  });
  it('con un único líder no hay empate', () => {
    let p = partidaEmpezada({ equipos: 2, config: configCon({ rondas: 1 }, 'artista') });
    p = ok(ok(p, { tipo: 'girar' }, azar), { tipo: 'empezarPrueba' });
    p = ok(ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } }), { tipo: 'siguiente' });
    p = jugarHastaElFinal(p);
    expect(p.estado.ganadores).toEqual(['e1']);
    expect(p.estado.empate).toBe('ninguno');
  });
});

describe('empate', () => {
  const empatada = () => jugarHastaElFinal(partidaEmpezada({ equipos: 3, config: configCon({ rondas: 1 }) }));

  it('todos a cero: empate entre todos', () => {
    const p = empatada();
    expect(p.estado.empate).toBe('pendiente');
    expect(p.estado.ganadores).toEqual(['e1', 'e2', 'e3']);
  });
  it('victoria compartida: se queda en FINAL con los ganadores', () => {
    const p = ok(empatada(), { tipo: 'resolverEmpate', decision: 'compartida' });
    expect(p.estado.fase).toBe('FINAL');
    expect(p.estado.empate).toBe('compartida');
    expect(p.estado.ganadores).toHaveLength(3);
  });
  it('desempate: ronda extra solo con los empatados y luego vuelve a terminar', () => {
    let p = ok(empatada(), { tipo: 'resolverEmpate', decision: 'desempate' });
    expect(p.estado.fase).toBe('TURNO');
    expect(p.estado.ordenTurnos.slice(3)).toEqual(['e1', 'e2', 'e3']);
    p = jugarHastaElFinal(p);
    expect(p.estado.fase).toBe('FINAL');
  });
  it('el desempate lo gana quien puntúa en la ronda extra', () => {
    let p = ok(empatada(), { tipo: 'resolverEmpate', decision: 'desempate' });
    p = ok(p, { tipo: 'ajustarPuntos', equipoId: 'e2', delta: 1 });
    p = jugarHastaElFinal(p);
    expect(p.estado.ganadores).toEqual(['e2']);
    expect(p.estado.empate).toBe('ninguno');
  });
  it('no se puede resolver un empate que no existe', () => {
    expect(aplicar(partidaEmpezada(), { tipo: 'resolverEmpate', decision: 'compartida' }, azar).ok).toBe(false);
  });
});

describe('ajustes manuales', () => {
  it('suma y resta puntos sin bajar de cero', () => {
    let p = partidaEmpezada();
    p = ok(p, { tipo: 'ajustarPuntos', equipoId: 'e1', delta: 5 });
    p = ok(p, { tipo: 'ajustarPuntos', equipoId: 'e1', delta: -2 });
    expect(puntosDe(p.estado, 'e1')).toBe(3);
    p = ok(p, { tipo: 'ajustarPuntos', equipoId: 'e1', delta: -10 });
    expect(puntosDe(p.estado, 'e1')).toBe(0);
    expect(aplicar(p, { tipo: 'ajustarPuntos', equipoId: 'e1', delta: -1 }, azar).ok).toBe(false);
  });
  it('rechaza equipos inexistentes, ceros y decimales', () => {
    const p = partidaEmpezada();
    expect(aplicar(p, { tipo: 'ajustarPuntos', equipoId: 'zzz', delta: 1 }, azar).ok).toBe(false);
    expect(aplicar(p, { tipo: 'ajustarPuntos', equipoId: 'e1', delta: 0 }, azar).ok).toBe(false);
    expect(aplicar(p, { tipo: 'ajustarPuntos', equipoId: 'e1', delta: 1.5 }, azar).ok).toBe(false);
  });
  it('no se puede ajustar antes de empezar', () => {
    const r = crearPartida(equipos(2), canciones(40), CONFIG_POR_DEFECTO);
    expect(r.ok && aplicar(r.partida, { tipo: 'ajustarPuntos', equipoId: 'e1', delta: 1 }, azar).ok).toBe(false);
  });
});

describe('pausa', () => {
  it('bloquea las acciones de juego pero deja ajustar puntos y reanudar', () => {
    const p = ok(enPrueba(), { tipo: 'pausar' });
    expect(aplicar(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } }, azar).ok).toBe(false);
    expect(aplicar(p, { tipo: 'tiempoAgotado' }, azar).ok).toBe(false);
    expect(aplicar(p, { tipo: 'ajustarPuntos', equipoId: 'e1', delta: 1 }, azar).ok).toBe(true);
    const r = ok(p, { tipo: 'reanudar' });
    expect(r.estado.pausado).toBe(false);
    expect(r.estado.fase).toBe('PRUEBA');
  });
  it('no se puede reanudar si no está en pausa ni pausar antes de empezar', () => {
    expect(aplicar(partidaEmpezada(), { tipo: 'reanudar' }, azar).ok).toBe(false);
    const r = crearPartida(equipos(2), canciones(40), CONFIG_POR_DEFECTO);
    expect(r.ok && aplicar(r.partida, { tipo: 'pausar' }, azar).ok).toBe(false);
  });
});

describe('deshacer', () => {
  it('vuelve al estado anterior, incluidos puntos y líneas', () => {
    const base = enPrueba({ config: configCon({}, 'cronologia') });
    const { bueno } = huecos(base.estado);
    const acertada = ok(base, { tipo: 'responder', respuesta: { tipo: 'hueco', indice: bueno } });
    const r = deshacer(acertada);
    expect(r.ok && r.partida.estado).toEqual(base.estado);
    expect(r.ok && r.partida.estado.fase).toBe('PRUEBA');
  });
  it('se puede deshacer varias veces hasta el principio', () => {
    let p = partidaEmpezada();
    p = ok(ok(p, { tipo: 'girar' }, azar), { tipo: 'empezarPrueba' });
    for (let i = 0; i < 3; i++) {
      const r = deshacer(p);
      expect(r.ok).toBe(true);
      if (r.ok) p = r.partida;
    }
    expect(p.estado.fase).toBe('INICIO');
    expect(deshacer(p).ok).toBe(false);
  });
  it('deshacer un robo devuelve la fase ROBO y quita el punto', () => {
    const fallada = ok(enPrueba({ config: configCon({}, 'titulo') }), { tipo: 'responder', respuesta: { tipo: 'dj', acierto: false } });
    const robado = ok(ok(fallada, { tipo: 'robar', equipoId: 'e2' }), { tipo: 'responderRobo', respuesta: { tipo: 'dj', acierto: true } });
    const r = deshacer(robado);
    expect(r.ok && r.partida.estado.fase).toBe('ROBANDO');
    expect(r.ok && puntosDe(r.partida.estado, 'e2')).toBe(0);
  });
  it('no modifica la partida original', () => {
    const p = ok(partidaEmpezada(), { tipo: 'girar' }, azar);
    const copia = structuredClone(p);
    deshacer(p);
    expect(p).toEqual(copia);
  });
});

describe('invariantes', () => {
  it('las acciones rechazadas no cambian el estado', () => {
    const p = partidaEmpezada();
    const copia = structuredClone(p);
    aplicar(p, { tipo: 'siguiente' }, azar);
    expect(p).toEqual(copia);
  });
  it('los puntos coinciden con el historial en una partida completa', () => {
    let p = partidaEmpezada({ equipos: 4, canciones: 60, config: configCon({ rondas: 5 }) });
    let aciertos = 0;
    while (p.estado.fase !== 'FINAL') {
      p = ok(ok(p, { tipo: 'girar' }, azar), { tipo: 'empezarPrueba' });
      const acierta = p.estado.turno % 2 === 0;
      p = ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: acierta } });
      if (acierta) aciertos++;
      if (p.estado.fase === 'ROBO') p = ok(p, { tipo: 'nadieRoba' });
      p = ok(p, { tipo: 'siguiente' });
    }
    const total = Object.values(marcador(p.estado)).reduce((a, b) => a + b, 0);
    expect(total).toBe(p.estado.historial.reduce((a, h) => a + h.puntos, 0));
    expect(aciertos).toBe(10);
    expect(p.estado.turno).toBe(20);
  });
  it('mismo estado y misma semilla dan el mismo resultado', () => {
    const a = ok(partidaEmpezada({ semilla: 5 }), { tipo: 'girar' }, azarConSemilla(3));
    const b = ok(partidaEmpezada({ semilla: 5 }), { tipo: 'girar' }, azarConSemilla(3));
    expect(a.estado).toEqual(b.estado);
  });
});

