import type { Sala } from '../servidor/sala';
import {
  CONFIG_POR_DEFECTO,
  aplicar,
  azarConSemilla,
  crearPartida,
  type Accion,
  type Azar,
  type Cancion,
  type Config,
  type Equipo,
  type Partida,
  type Prueba,
} from '../juego';

export const equipos = (n: number): Equipo[] =>
  Array.from({ length: n }, (_, i) => ({ id: `e${i + 1}`, nombre: `Equipo ${i + 1}` }));

/** n canciones con años 1980, 1981, ... */
export const canciones = (n: number): Cancion[] =>
  Array.from({ length: n }, (_, i) => ({ id: `c${i + 1}`, titulo: `Título ${i + 1}`, artista: `Artista ${i + 1}`, anio: 1980 + i }));

export function configCon(cambios: Partial<Config> = {}, soloPrueba?: Prueba): Config {
  // Copia profunda: si no, los tests compartirían (y mutarían) la configuración por defecto.
  const config: Config = { ...structuredClone(CONFIG_POR_DEFECTO), ...cambios };
  if (soloPrueba) {
    config.pruebas = Object.fromEntries(
      Object.entries(CONFIG_POR_DEFECTO.pruebas).map(([p, ajuste]) => [p, { ...ajuste, activa: p === soloPrueba }]),
    ) as Config['pruebas'];
  }
  return config;
}

/** Aplica una acción y falla la prueba si no es válida. */
export function ok(partida: Partida, accion: Accion, azar: Azar = azarConSemilla(1)): Partida {
  const r = aplicar(partida, accion, azar);
  if (!r.ok) throw new Error(`Acción ${accion.tipo} rechazada: ${r.error}`);
  return r.partida;
}

/** Crea una partida ya empezada. */
export function partidaEmpezada(opciones: { equipos?: number; canciones?: number; config?: Config; semilla?: number } = {}): Partida {
  const r = crearPartida(equipos(opciones.equipos ?? 3), canciones(opciones.canciones ?? 40), opciones.config ?? CONFIG_POR_DEFECTO);
  if (!r.ok) throw new Error(r.error);
  return ok(r.partida, { tipo: 'empezar' }, azarConSemilla(opciones.semilla ?? 1));
}

/** Lleva la partida hasta la fase PRUEBA. */
export function enPrueba(opciones: Parameters<typeof partidaEmpezada>[0] = {}): Partida {
  const azar = azarConSemilla(opciones.semilla ?? 1);
  return ok(ok(partidaEmpezada(opciones), { tipo: 'girar' }, azar), { tipo: 'empezarPrueba' });
}

/** Un invitado de principio a fin: el DJ lo apunta en la lista y su móvil elige ese nombre. */
export function entrar(sala: Sala, movilId: string, nombre: string, equipoId = ''): ReturnType<Sala['elegir']> {
  const persona = sala.listar().find((j) => j.nombre === nombre);
  if (persona || sala.obtener(movilId)) return sala.elegir(movilId, persona?.publico);
  const alta = sala.anadir(nombre, equipoId);
  return alta.ok ? sala.elegir(movilId, alta.jugador.publico) : alta;
}
