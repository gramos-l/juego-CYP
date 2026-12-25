import { describe, expect, it } from 'vitest';
import {
  CONFIG_POR_DEFECTO,
  aplicar,
  azarConSemilla,
  crearPartida,
  decadaDe,
  deshacer,
  equipoEnTurno,
  marcador,
  puntosDe,
  rondaActual,
  porAnio,
  type Accion,
  type Estado,
  type Partida,
} from '../juego';
import { canciones, configCon, enPrueba, equipos, ok, partidaEmpezada } from './ayudas';

const azar = azarConSemilla(7);

/** Orden correcto (de más antigua a más nueva) y uno equivocado (al revés) para el trío en juego. */
function ordenes(estado: Estado): { bueno: string[]; malo: string[] } {
  const bueno = porAnio(estado.trio).map((c) => c.id);
  return { bueno, malo: [...bueno].reverse() };
}

/** Avanza turnos fallando siempre hasta el final. */
function jugarHastaElFinal(partida: Partida): Partida {
  let p = partida;
  while (p.estado.fase !== 'FINAL') {
    p = ok(ok(ok(p, { tipo: 'girar' }, azar), { tipo: 'empezarPrueba' }), { tipo: 'tiempoAgotado' });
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
  it('exige al menos tres canciones, las que se ordenan en la Cronología', () => {
    expect(crearPartida(equipos(4), canciones(2), CONFIG_POR_DEFECTO).ok).toBe(false);
    expect(crearPartida(equipos(4), canciones(3), CONFIG_POR_DEFECTO).ok).toBe(true);
  });
  it('rechaza ids duplicados de equipos y de canciones', () => {
    const duplicados = [{ id: 'x', nombre: 'A' }, { id: 'x', nombre: 'B' }];
    expect(crearPartida(duplicados, canciones(40), CONFIG_POR_DEFECTO).ok).toBe(false);
    expect(crearPartida(equipos(2), [...canciones(40), canciones(1)[0]!], CONFIG_POR_DEFECTO).ok).toBe(false);
  });
  it('no deja empezar con «Año de la canción» si ninguna canción cae en una década con botón', () => {
    // Música clásica: de 1700 a 1880. La ruleta caería en una prueba imposible y el turno no avanzaría.
    const clasicas = canciones(10).map((c, i) => ({ ...c, anio: 1700 + i * 20 }));
    const r = crearPartida(equipos(2), clasicas, configCon({}, 'decada'));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/Año de la canción/);
    // Las mismas canciones valen para las otras pruebas, y basta una con botón para poder jugarla.
    expect(crearPartida(equipos(2), clasicas, configCon({}, 'cronologia')).ok).toBe(true);
    expect(crearPartida(equipos(2), [...clasicas, { ...clasicas[0]!, id: 'c99', anio: 1985 }], configCon({}, 'decada')).ok).toBe(true);
  });
});

describe('empezar', () => {
  it('pasa a TURNO sin repartir canciones: todas siguen libres', () => {
    const { estado } = partidaEmpezada({ equipos: 4 });
    expect(estado.fase).toBe('TURNO');
    expect(estado.usadas).toEqual([]);
    expect(estado.trio).toEqual([]);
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
      { tipo: 'siguiente' },
      { tipo: 'cambiarCancion' },
    ] as const) {
      expect(aplicar(p, accion, azar).ok, accion.tipo).toBe(false);
    }
  });
  it('girar elige una prueba activa y su contenido: una canción, o tres si es Cronología', () => {
    for (let semilla = 1; semilla <= 30; semilla++) {
      const { estado } = ok(partidaEmpezada(), { tipo: 'girar' }, azarConSemilla(semilla));
      expect(estado.fase).toBe('GIRANDO');
      if (estado.prueba === 'cronologia') {
        expect(estado.cancionActual).toBeNull();
        expect(new Set(estado.trio.map((c) => c.id)).size).toBe(3);
        expect(estado.usadas).toEqual(estado.trio.map((c) => c.id));
      } else {
        expect(estado.trio).toEqual([]);
        expect(estado.cancionActual).not.toBeNull();
      }
    }
  });
  it('el trío de Cronología tiene años distintos siempre que sea posible', () => {
    const config = configCon({}, 'cronologia');
    for (let semilla = 1; semilla <= 30; semilla++) {
      const { estado } = ok(partidaEmpezada({ config }), { tipo: 'girar' }, azarConSemilla(semilla));
      expect(new Set(estado.trio.map((c) => c.anio)).size).toBe(3);
    }
  });
  it('solo sale una prueba activa', () => {
    const config = configCon({}, 'decada');
    for (let semilla = 1; semilla <= 20; semilla++) {
      const p = ok(partidaEmpezada({ config }), { tipo: 'girar' }, azarConSemilla(semilla));
      expect(p.estado.prueba).toBe('decada');
    }
  });
  it('no repite canciones entre turnos', () => {
    let p = partidaEmpezada({ canciones: 30, config: configCon({}, 'artista') });
    const vistas = new Set<string>();
    for (let i = 0; i < 6; i++) {
      p = ok(ok(ok(p, { tipo: 'girar' }, azar), { tipo: 'empezarPrueba' }), { tipo: 'tiempoAgotado' });
        expect(vistas.has(p.estado.cancionActual!.id)).toBe(false);
      vistas.add(p.estado.cancionActual!.id);
      p = ok(p, { tipo: 'siguiente' });
    }
  });
});

describe('cronología', () => {
  const config = configCon({}, 'cronologia');

  it('acierto: ordenar bien las tres canciones suma 2 puntos', () => {
    const p = enPrueba({ config });
    const equipo = equipoEnTurno(p.estado) as string;
    const r = ok(p, { tipo: 'responder', respuesta: { tipo: 'orden', ids: ordenes(p.estado).bueno } });
    expect(r.estado.fase).toBe('SOLUCION');
    expect(r.estado.resultado).toBe('acierto');
    expect(puntosDe(r.estado, equipo)).toBe(2);
  });
  it('fallo: un orden equivocado da 0 puntos y pasa a la solución', () => {
    const p = enPrueba({ config });
    const equipo = equipoEnTurno(p.estado) as string;
    const r = ok(p, { tipo: 'responder', respuesta: { tipo: 'orden', ids: ordenes(p.estado).malo } });
    expect(r.estado.fase).toBe('SOLUCION');
    expect(puntosDe(r.estado, equipo)).toBe(0);
  });
  it('acertar solo dos de las tres posiciones no cuenta', () => {
    const p = enPrueba({ config });
    const [a, b, c] = ordenes(p.estado).bueno as [string, string, string];
    const r = ok(p, { tipo: 'responder', respuesta: { tipo: 'orden', ids: [a, c, b] } });
    expect(r.estado.resultado).toBe('fallo');
  });
  it('rechaza un orden que no es exactamente el trío (repetidas, ajenas o incompletas)', () => {
    const p = enPrueba({ config });
    const [a, b] = ordenes(p.estado).bueno as [string, string, string];
    for (const ids of [[a, b], [a, a, b], [a, b, 'c999'], [a, b, a, b]]) {
      expect(aplicar(p, { tipo: 'responder', respuesta: { tipo: 'orden', ids } }, azar).ok, ids.join()).toBe(false);
    }
  });
  it('con dos del mismo año vale cualquier orden entre ellas', () => {
    const base = enPrueba({ config });
    const trio = [
      { id: 'x', titulo: 'X', artista: 'X', anio: 1990 },
      { id: 'y', titulo: 'Y', artista: 'Y', anio: 1990 },
      { id: 'z', titulo: 'Z', artista: 'Z', anio: 2000 },
    ];
    const p = { ...base, estado: { ...base.estado, trio } };
    expect(ok(p, { tipo: 'responder', respuesta: { tipo: 'orden', ids: ['y', 'x', 'z'] } }).estado.resultado).toBe('acierto');
    expect(ok(p, { tipo: 'responder', respuesta: { tipo: 'orden', ids: ['x', 'z', 'y'] } }).estado.resultado).toBe('fallo');
  });
  it('rechaza una respuesta de década en una prueba de cronología', () => {
    const p = enPrueba({ config });
    expect(aplicar(p, { tipo: 'responder', respuesta: { tipo: 'decada', decada: 1980 } }, azar).ok).toBe(false);
  });
  it('el DJ puede validar de palabra', () => {
    const p = enPrueba({ config });
    const equipo = equipoEnTurno(p.estado) as string;
    const r = ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } });
    expect(puntosDe(r.estado, equipo)).toBe(2);
  });
  it('cambiar las canciones da otras tres y deja libres las anteriores', () => {
    const p = enPrueba({ config });
    const antes = p.estado.trio.map((c) => c.id);
    const r = ok(p, { tipo: 'cambiarCancion' }, azarConSemilla(99));
    const despues = r.estado.trio.map((c) => c.id);
    expect(despues).toHaveLength(3);
    expect(despues.some((id) => antes.includes(id))).toBe(false);
    expect(r.estado.usadas.filter((id) => antes.includes(id))).toEqual([]);
  });
  it('al pasar al siguiente turno el trío se vacía', () => {
    const p = enPrueba({ config });
    const r = ok(ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } }), { tipo: 'siguiente' });
    expect(r.estado.trio).toEqual([]);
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
  it('rechaza un orden de canciones en una prueba de década', () => {
    const p = enPrueba({ config });
    expect(aplicar(p, { tipo: 'responder', respuesta: { tipo: 'orden', ids: ['c1', 'c2', 'c3'] } }, azar).ok).toBe(false);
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
    expect(aplicar(p, { tipo: 'responder', respuesta: { tipo: 'orden', ids: ['c1', 'c2', 'c3'] } }, azar).ok).toBe(false);
  });
});

describe('tiempo agotado', () => {
  it('cuenta como fallo', () => {
    const r = ok(enPrueba(), { tipo: 'tiempoAgotado' });
    expect(r.estado.resultado).toBe('fallo');
    expect(r.estado.fase).toBe('SOLUCION');
  });
  it('el motor no bloquea al DJ: puede validar sin que se haya llamado a tiempoAgotado', () => {
    // El bloqueo de los móviles al llegar a cero es cosa del servidor; el motor solo recibe
    // `tiempoAgotado` si el DJ no acepta una respuesta oral.
    const p = enPrueba({ config: configCon({}, 'artista') });
    expect(ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } }).estado.resultado).toBe('acierto');
  });
});

describe('fallo sin robo', () => {
  it('un fallo del DJ va directo a la solución y nadie puntúa', () => {
    const p = ok(enPrueba({ config: configCon({}, 'titulo') }), { tipo: 'responder', respuesta: { tipo: 'dj', acierto: false } });
    expect(p.estado.fase).toBe('SOLUCION');
    expect(p.estado.resultado).toBe('fallo');
    expect(marcador(p.estado)).toEqual({ e1: 0, e2: 0, e3: 0 });
  });
  it('no existe ninguna acción de robo', () => {
    const p = ok(enPrueba(), { tipo: 'tiempoAgotado' });
    for (const tipo of ['robar', 'responderRobo', 'nadieRoba']) {
      expect(aplicar(p, { tipo, equipoId: 'e2' } as unknown as Accion, azar).ok, tipo).toBe(false);
    }
  });
  it('deshacer un acierto quita los puntos y vuelve a la prueba', () => {
    const p = enPrueba({ config: configCon({}, 'titulo') });
    const equipo = equipoEnTurno(p.estado) as string;
    const r = deshacer(ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } }));
    expect(r.ok && r.partida.estado.fase).toBe('PRUEBA');
    expect(r.ok && puntosDe(r.partida.estado, equipo)).toBe(0);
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
  it('cuando se acaban las canciones libres vuelve a barajar todas', () => {
    // 4 canciones y 6 turnos con una sola canción cada uno: en el quinto ya no queda ninguna libre.
    let p = partidaEmpezada({ equipos: 2, canciones: 4, config: configCon({ rondas: 3 }, 'artista') });
    for (let turno = 0; turno < 6; turno++) {
      p = ok(ok(p, { tipo: 'girar' }, azarConSemilla(turno + 1)), { tipo: 'empezarPrueba' });
      p = ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: false } });
      p = ok(p, { tipo: 'siguiente' });
    }
    expect(p.estado.fase).toBe('FINAL');
    expect(p.estado.rebarajadas).toBe(1);
  });
  it('la Cronología necesita tres canciones libres y vuelve a barajar si faltan', () => {
    let p = partidaEmpezada({ equipos: 2, canciones: 4, config: configCon({ rondas: 2 }, 'cronologia') });
    p = ok(ok(p, { tipo: 'girar' }), { tipo: 'empezarPrueba' });
    p = ok(ok(p, { tipo: 'responder', respuesta: { tipo: 'dj', acierto: true } }), { tipo: 'siguiente' });
    p = ok(p, { tipo: 'girar' }, azar); // solo quedaba una libre: se vuelven a barajar las cuatro
    expect(p.estado.rebarajadas).toBe(1);
    expect(p.estado.trio).toHaveLength(3);
  });
  it('avisa si no se pueden cambiar las canciones porque no hay otras', () => {
    // Solo hay tres canciones y todas están en juego: no hay con qué sustituirlas.
    const p = ok(partidaEmpezada({ equipos: 2, canciones: 3, config: configCon({}, 'cronologia') }), { tipo: 'girar' });
    const r = aplicar(p, { tipo: 'cambiarCancion' }, azar);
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

describe('corregir puntos con la partida terminada', () => {
  /** Partida de 3 equipos que termina con e1 ganando por 1 punto. */
  const ganaE1 = () => jugarHastaElFinal(ok(partidaEmpezada({ equipos: 3, config: configCon({ rondas: 1 }) }), { tipo: 'ajustarPuntos', equipoId: 'e1', delta: 1 }));

  it('si otro equipo pasa a ir primero, el ganador cambia (y con él quién elige canción para la boda)', () => {
    const final = ganaE1();
    expect(final.estado.ganadores).toEqual(['e1']);
    const p = ok(final, { tipo: 'ajustarPuntos', equipoId: 'e2', delta: 2 });
    expect(p.estado.ganadores).toEqual(['e2']);
    expect(p.estado.empate).toBe('ninguno');
  });
  it('si la corrección deja un empate, el DJ vuelve a decidir cómo resolverlo', () => {
    const p = ok(ganaE1(), { tipo: 'ajustarPuntos', equipoId: 'e2', delta: 1 });
    expect(p.estado.ganadores).toEqual(['e1', 'e2']);
    expect(p.estado.empate).toBe('pendiente');
  });
  it('una victoria compartida ya decidida se mantiene si siguen empatados los mismos equipos', () => {
    let p = partidaEmpezada({ equipos: 3, config: configCon({ rondas: 1 }) });
    for (const [equipoId, delta] of [['e1', 2], ['e2', 2], ['e3', 1]] as const) p = ok(p, { tipo: 'ajustarPuntos', equipoId, delta });
    p = ok(jugarHastaElFinal(p), { tipo: 'resolverEmpate', decision: 'compartida' });
    p = ok(p, { tipo: 'ajustarPuntos', equipoId: 'e3', delta: -1 });
    expect(p.estado.ganadores).toEqual(['e1', 'e2']);
    expect(p.estado.empate).toBe('compartida');
    // Pero si se une otro equipo al empate, es otro empate: hay que volver a decidir.
    p = ok(p, { tipo: 'ajustarPuntos', equipoId: 'e3', delta: 2 });
    expect(p.estado.ganadores).toEqual(['e1', 'e2', 'e3']);
    expect(p.estado.empate).toBe('pendiente');
  });
  it('deshacer la corrección devuelve el ganador de antes', () => {
    const final = ganaE1();
    const r = deshacer(ok(final, { tipo: 'ajustarPuntos', equipoId: 'e2', delta: 2 }));
    expect(r.ok && r.partida.estado).toEqual(final.estado);
  });
});

describe('acciones guardadas que ya no tienen sentido', () => {
  // Lo que llega por la red ya viene filtrado, pero al reabrir la app se repiten las acciones guardadas,
  // quizá por otra versión del juego. El motor tiene que rechazarlas sin romperse ni hacer otra cosa.
  it('rechaza una respuesta de un tipo que no existe, o sin respuesta', () => {
    const p = enPrueba();
    for (const respuesta of [{ tipo: 'inventada' }, undefined, null]) {
      const r = aplicar(p, { tipo: 'responder', respuesta } as unknown as Accion, azar);
      expect(r.ok).toBe(false);
    }
  });
  it('rechaza una decisión de empate que no existe en vez de tomarla por un desempate', () => {
    const final = jugarHastaElFinal(partidaEmpezada({ equipos: 3, config: configCon({ rondas: 1 }) }));
    expect(aplicar(final, { tipo: 'resolverEmpate', decision: 'otra' } as unknown as Accion, azar).ok).toBe(false);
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
  it('vuelve al estado anterior, incluidos puntos y trío', () => {
    const base = enPrueba({ config: configCon({}, 'cronologia') });
    const { bueno } = ordenes(base.estado);
    const acertada = ok(base, { tipo: 'responder', respuesta: { tipo: 'orden', ids: bueno } });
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


describe('Década con canciones antiguas', () => {
  it('no elige para Década una canción cuya década no tiene botón, pero sí para las demás pruebas', async () => {
    const { tieneDecadaJugable } = await import('../juego/cronologia');
    expect(tieneDecadaJugable(1680)).toBe(false);
    expect(tieneDecadaJugable(1937)).toBe(false);
    expect(tieneDecadaJugable(1950)).toBe(true);
    expect(tieneDecadaJugable(2029)).toBe(true);
    expect(tieneDecadaJugable(2030)).toBe(false);
  });

  it('en una partida solo de Década las de 1680 y 1937 no salen nunca, ni al girar ni al cambiar', () => {
    const lista = canciones(40).map((c, i) => (i < 20 ? { ...c, anio: i % 2 === 0 ? 1680 : 1937 } : c));
    const r = crearPartida(equipos(2), lista, configCon({ rondas: 30 }, 'decada'));
    if (!r.ok) throw new Error(r.error);
    let p = ok(r.partida, { tipo: 'empezar' });
    const az = azarConSemilla(3);
    for (let i = 0; i < 30; i++) {
      p = ok(p, { tipo: 'girar' }, az);
      expect(p.estado.cancionActual!.anio).toBeGreaterThanOrEqual(1950);
      p = ok(p, { tipo: 'cambiarCancion' }, az);
      expect(p.estado.cancionActual!.anio).toBeGreaterThanOrEqual(1950);
      p = ok(ok(p, { tipo: 'empezarPrueba' }), { tipo: 'tiempoAgotado' });
        p = ok(p, { tipo: 'siguiente' });
    }
  });

  it('en Cronología las antiguas sí pueden salir', () => {
    const lista = canciones(6).map((c, i) => (i < 3 ? { ...c, anio: 1680 + i * 100 } : c));
    const r = crearPartida(equipos(2), lista, configCon({}, 'cronologia'));
    if (!r.ok) throw new Error(r.error);
    const p = ok(ok(r.partida, { tipo: 'empezar' }), { tipo: 'girar' }, azarConSemilla(1));
    expect(p.estado.trio).toHaveLength(3);
  });
});
