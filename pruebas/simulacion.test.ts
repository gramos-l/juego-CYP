import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  PRUEBAS,
  aplicar,
  azarConSemilla,
  crearPartida,
  deshacer,
  tieneDecadaJugable,
  type Azar,
  type Cancion,
  type Config,
  type Equipo,
  type Estado,
  type Partida,
} from '../juego';
import { Rotura, catalogo, comprobar, config, equipos, exigir, jugadaNormal, jugadaRara, semillaDe, uno, type Jugada } from './reglas';

/*
 * Simulación del motor: partidas al azar (con semilla, repetibles) que intentan romperlo.
 *
 * No es fuerza bruta: cada escenario ataca una sola parte del juego con una tanda pequeña de partidas,
 * así un fallo ya dice dónde está. Y cuando una partida rompe una regla, se reduce sola: se van quitando
 * pasos mientras siga fallando igual, hasta dejar la secuencia mínima que lo reproduce.
 *
 *   TANDA=5 npx vitest run pruebas/simulacion.test.ts        → 5 veces más partidas por escenario
 *   ESCENARIO=empates SEMILLA=12 npx vitest run pruebas/...  → repite una sola partida
 */

const TANDA = Number(process.env.TANDA ?? 1);
const SOLO_ESCENARIO = process.env.ESCENARIO ?? null;
const SOLO_SEMILLA = process.env.SEMILLA === undefined ? null : Number(process.env.SEMILLA);

// ---------- Ejecutar una secuencia comprobando cada paso ----------

interface Paso {
  jugada: Jugada;
  semilla: number;
}

const intentar = (p: Partida, paso: Paso) =>
  paso.jugada === 'deshacer' ? deshacer(p) : aplicar(p, paso.jugada, azarConSemilla(paso.semilla));

const describirPaso = (paso: Paso) => (paso.jugada === 'deshacer' ? 'deshacer' : JSON.stringify(paso.jugada));

/**
 * Aplica los pasos uno a uno y comprueba todo después de cada uno. Los rechazados se saltan (como en el
 * juego real), pero tienen que dejar la partida igual. Lanza `Rotura` en el primer paso que rompe algo.
 */
function ejecutar(inicio: Partida, pasos: readonly Paso[]): { partida: Partida; aceptados: Paso[] } {
  let p = inicio;
  const aceptados: Paso[] = [];
  comprobar(p.estado);
  for (const [n, paso] of pasos.entries()) {
    const antes = p;
    // Solo el estado en juego: fotografiar también `pasado` costaría más en cada paso.
    const foto = JSON.stringify(antes.estado);
    const que = describirPaso(paso);
    let r;
    try {
      r = intentar(p, paso);
    } catch (error) {
      throw new Rotura(`paso ${n}: el motor lanza una excepción con ${que}: ${(error as Error).message}`, 'excepción en el motor');
    }
    // El motor nunca modifica la partida que recibe: deshacer guarda referencias a los estados viejos.
    exigir(JSON.stringify(antes.estado) === foto, 'el motor modificó la partida que recibió', que);
    if (!r.ok) continue;
    p = r.partida;
    aceptados.push(paso);
    try {
      comprobar(p.estado);
      if (paso.jugada !== 'deshacer') {
        const vuelta = deshacer(p);
        exigir(vuelta.ok && isDeepStrictEqual(vuelta.partida.estado, antes.estado), 'deshacer no vuelve al estado anterior', paso.jugada.tipo);
      }
    } catch (error) {
      if (!(error instanceof Rotura)) throw error;
      throw new Rotura(`paso ${n} (${que}, ${antes.estado.fase} → ${p.estado.fase}): ${error.message}`, error.clave);
    }
  }
  return { partida: p, aceptados };
}

/** Como al reabrir la app: se crea de cero con lo guardado (pasado por JSON) y se repite lo aceptado. */
function reproducir(inicio: Partida, aceptados: readonly Paso[]): Partida {
  const e = JSON.parse(JSON.stringify(inicio.estado)) as Estado;
  const creada = crearPartida(e.equipos, e.canciones, e.config);
  exigir(creada.ok, 'no se puede recrear la partida guardada');
  let p = creada.partida;
  for (const [i, paso] of aceptados.entries()) {
    const r = intentar(p, paso);
    exigir(r.ok, 'al reabrir, una acción guardada ya no se puede repetir', `acción ${i}: ${r.ok ? '' : r.error}`);
    p = r.partida;
  }
  return p;
}

/** Desde donde esté, un DJ sensato tiene que poder llegar siempre al final. */
function llegarAlFinal(inicio: Partida, semilla: number): void {
  // Otra semilla, para que el final no repita las mismas jugadas que la partida.
  const azar = azarConSemilla(semilla + 1_000_000);
  let p = inicio;
  let rechazos = 0;
  for (let n = 0; n < 3000; n++) {
    const e = p.estado;
    if (e.fase === 'FINAL' && e.empate !== 'pendiente') return;
    let accion = jugadaNormal(e, azar);
    if (e.fase === 'FINAL') accion = { tipo: 'resolverEmpate', decision: 'compartida' };
    const r = aplicar(p, accion, azarConSemilla(semillaDe(azar)));
    if (r.ok) {
      p = r.partida;
      rechazos = 0;
    } else {
      exigir(++rechazos < 40, 'la partida se queda atascada', `${accion.tipo} en ${e.fase}: ${r.error}`);
    }
  }
  throw new Rotura('la partida no termina nunca');
}

/** Una partida entera: la jugada de cada paso depende del estado, así que se genera sobre la marcha. */
function jugarPartida(esc: Escenario, semilla: number): { inicio: Partida; intentados: Paso[] } | null {
  const azar = azarConSemilla(semilla);
  const canciones = esc.catalogo(azar);
  const ajustes = esc.config(azar);
  const creada = crearPartida(esc.equipos(azar), canciones, ajustes);
  if (!creada.ok) {
    // Solo se puede negar a crearla si una prueba activa no tendría nunca canciones con las que jugarse.
    const imposible = ajustes.pruebas.decada.activa && !canciones.some((c) => tieneDecadaJugable(c.anio));
    exigir(imposible, 'se niega a crear una partida válida', creada.error);
    return null;
  }
  const inicio = creada.partida;
  const intentados: Paso[] = [];
  let p = inicio;
  for (let n = 0; n < esc.pasos; n++) {
    const paso = { jugada: esc.jugada(p.estado, azar), semilla: semillaDe(azar) };
    intentados.push(paso);
    // Aquí solo se genera la partida; si algo lanza, lo detecta y lo explica `ejecutar` al revisarla.
    let r;
    try {
      r = intentar(p, paso);
    } catch {
      break;
    }
    if (r.ok) p = r.partida;
  }
  return { inicio, intentados };
}

/** Todo lo que se comprueba de una partida. Lanza `Rotura` si algo falla. */
function revisar(inicio: Partida, pasos: readonly Paso[], semilla: number): void {
  const { partida, aceptados } = ejecutar(inicio, pasos);
  const repetida = reproducir(inicio, aceptados);
  exigir(isDeepStrictEqual(repetida.estado, partida.estado), 'al reabrir la app la partida no queda igual');
  exigir(repetida.pasado.length === partida.pasado.length, 'al reabrir la app se pierde el historial para deshacer');
  llegarAlFinal(partida, semilla);
}

/**
 * Reduce un fallo: quita pasos mientras la partida siga rompiendo la misma regla. Lo que queda es la
 * secuencia mínima, que dice qué hace falta de verdad para que pase.
 */
function reducir(inicio: Partida, pasos: Paso[], semilla: number, clave: string): Paso[] {
  const fallaIgual = (candidatos: Paso[]) => {
    try {
      revisar(inicio, candidatos, semilla);
      return false;
    } catch (error) {
      return error instanceof Rotura && error.clave === clave;
    }
  };
  let actual = pasos;
  // Primero se corta lo que sobra al final (lo de después del fallo no hace falta).
  for (let fin = 1; fin <= actual.length; fin++) {
    if (fallaIgual(actual.slice(0, fin))) {
      actual = actual.slice(0, fin);
      break;
    }
  }
  // Después se quitan pasos de uno en uno mientras siga fallando igual.
  let cambio = true;
  while (cambio) {
    cambio = false;
    for (let i = actual.length - 1; i >= 0; i--) {
      const sin = [...actual.slice(0, i), ...actual.slice(i + 1)];
      if (fallaIgual(sin)) {
        actual = sin;
        cambio = true;
      }
    }
  }
  return actual;
}

// ---------- Escenarios: cada uno ataca una parte ----------

interface Escenario {
  nombre: string;
  partidas: number;
  pasos: number;
  equipos: (azar: Azar) => Equipo[];
  catalogo: (azar: Azar) => Cancion[];
  config: (azar: Azar) => Config;
  jugada: (e: Estado, azar: Azar) => Jugada;
}

const ESCENARIOS: Escenario[] = [
  { nombre: 'partida normal', partidas: 25, pasos: 200, equipos, catalogo: catalogo.normal, config: (a) => config(a), jugada: jugadaNormal },
  ...PRUEBAS.map((prueba): Escenario => ({
    nombre: `solo ${prueba}`,
    partidas: 12,
    pasos: 150,
    equipos,
    catalogo: (a) => (a() < 0.5 ? catalogo.normal(a) : catalogo.mezcla(a)),
    config: (a) => config(a, { solo: prueba }),
    jugada: jugadaNormal,
  })),
  { nombre: 'catálogo mínimo (3 a 5 canciones)', partidas: 25, pasos: 150, equipos, catalogo: catalogo.minimo, config: (a) => config(a), jugada: jugadaNormal },
  { nombre: 'canciones del mismo año', partidas: 25, pasos: 150, equipos, catalogo: catalogo.mismoAnio, config: (a) => config(a, { con: 'cronologia' }), jugada: jugadaNormal },
  {
    nombre: 'música clásica y décadas sin botón',
    partidas: 25,
    pasos: 150,
    equipos,
    catalogo: (a) => (a() < 0.5 ? catalogo.clasica(a) : catalogo.mezcla(a)),
    config: (a) => config(a, { con: 'decada' }),
    jugada: jugadaNormal,
  },
  {
    nombre: 'deshacer a fondo',
    partidas: 25,
    pasos: 200,
    equipos,
    catalogo: catalogo.normal,
    config: (a) => config(a),
    jugada: (e, a) => (a() < 0.3 ? 'deshacer' : jugadaNormal(e, a)),
  },
  {
    nombre: 'pausas en cualquier momento',
    partidas: 25,
    pasos: 200,
    equipos,
    catalogo: catalogo.normal,
    config: (a) => config(a),
    jugada: (e, a) => {
      const r = a();
      if (r < 0.2) return { tipo: 'pausar' };
      if (r < 0.3 && e.pausado) return { tipo: 'ajustarPuntos', equipoId: uno(a, e.equipos).id, delta: uno(a, [-1, 1]) };
      return jugadaNormal(e, a);
    },
  },
  {
    nombre: 'final, empates y correcciones de puntos',
    partidas: 30,
    pasos: 200,
    equipos: (a) => equipos(a, 2, 3),
    catalogo: catalogo.normal,
    config: (a) => ({ ...config(a, { puntos: [0, 1] }), rondas: 1 }),
    jugada: (e, a) => (a() < 0.15 && e.fase !== 'INICIO' ? { tipo: 'ajustarPuntos', equipoId: uno(a, e.equipos).id, delta: uno(a, [-1, 1]) } : jugadaNormal(e, a)),
  },
  {
    nombre: 'jugadas sin sentido',
    partidas: 30,
    pasos: 200,
    equipos,
    catalogo: (a) => uno(a, [catalogo.normal, catalogo.minimo, catalogo.mezcla])(a),
    config: (a) => config(a),
    jugada: (e, a) => (a() < 0.5 ? jugadaRara(e, a) : a() < 0.1 ? 'deshacer' : jugadaNormal(e, a)),
  },
];

describe('simulación del motor', () => {
  for (const esc of ESCENARIOS) {
    if (SOLO_ESCENARIO !== null && !esc.nombre.includes(SOLO_ESCENARIO)) continue;
    const semillas = SOLO_SEMILLA !== null ? [SOLO_SEMILLA] : Array.from({ length: esc.partidas * TANDA }, (_, i) => i + 1);
    it(`${esc.nombre} (${semillas.length} partidas)`, () => {
      const fallos: string[] = [];
      const vistas = new Set<string>();
      for (const semilla of semillas) {
        let jugada: ReturnType<typeof jugarPartida>;
        try {
          jugada = jugarPartida(esc, semilla);
        } catch (error) {
          if (!(error instanceof Rotura)) throw error;
          fallos.push(`«${error.clave}» (SEMILLA=${semilla})\n  ${error.message}`);
          continue;
        }
        if (jugada === null) continue; // partida imposible, rechazada al crearla (y eso es lo correcto)
        const { inicio, intentados } = jugada;
        try {
          revisar(inicio, intentados, semilla);
        } catch (error) {
          if (!(error instanceof Rotura)) throw error;
          // Un fallo se reduce una sola vez: los demás de la misma clase solo se cuentan.
          if (vistas.has(error.clave)) continue;
          vistas.add(error.clave);
          const minimo = reducir(inicio, intentados, semilla, error.clave);
          const e = inicio.estado;
          fallos.push(
            [
              `«${error.clave}» (SEMILLA=${semilla})`,
              `  ${e.equipos.length} equipos, ${e.config.rondas} rondas, ${e.canciones.length} canciones (años ${[...new Set(e.canciones.map((c) => c.anio))].slice(0, 6).join(', ')}…), pruebas: ${PRUEBAS.filter((p) => e.config.pruebas[p].activa).join(', ')}`,
              `  pasos mínimos: ${minimo.map(describirPaso).join(' → ') || '(ninguno: falla al empezar)'}`,
              `  ${error.message}`,
            ].join('\n'),
          );
        }
      }
      expect(fallos, fallos.join('\n\n')).toEqual([]);
    }, 120_000);
  }
});
