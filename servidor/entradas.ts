import { PRUEBAS, type Accion, type AjustePrueba, type Config, type Prueba, type Respuesta } from '../juego';
import type { Intento } from './juego';

/*
 * Todo lo que llega por la red es `unknown`. Estas funciones lo convierten en un tipo del
 * dominio o devuelven null. No se confía en nada: ni en que sea un objeto ni en los tipos.
 */

const esObjeto = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

const esTexto = (x: unknown, max = 100): x is string => typeof x === 'string' && x.length > 0 && x.length <= max;

const esEntero = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x);

/** Identificador de acción que elige el cliente para evitar dobles pulsaciones. */
export function validarIdAccion(x: unknown): string | null {
  return typeof x === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(x) ? x : null;
}

export function validarRespuesta(x: unknown): Respuesta | null {
  if (!esObjeto(x)) return null;
  switch (x.tipo) {
    case 'orden':
      return Array.isArray(x.ids) && x.ids.length === 3 && x.ids.every((id) => typeof id === 'string' && id.length >= 1 && id.length <= 40)
        ? { tipo: 'orden', ids: x.ids as string[] }
        : null;
    case 'decada':
      return esEntero(x.decada) && x.decada % 10 === 0 && x.decada >= 1900 && x.decada <= 2100
        ? { tipo: 'decada', decada: x.decada }
        : null;
    case 'dj':
      return typeof x.acierto === 'boolean' ? { tipo: 'dj', acierto: x.acierto } : null;
    default:
      return null;
  }
}

/** Intención de un móvil: solo estas cuatro cosas existen para un jugador. */
export function validarIntento(x: unknown): Intento | null {
  if (!esObjeto(x)) return null;
  switch (x.tipo) {
    case 'girar':
      return { tipo: 'girar' };
    case 'robar':
      return { tipo: 'robar' };
    case 'responder':
    case 'responderRobo': {
      const respuesta = validarRespuesta(x.respuesta);
      return respuesta ? { tipo: x.tipo, respuesta } : null;
    }
    default:
      return null;
  }
}

/** Acción completa del motor, solo para Control. */
export function validarAccion(x: unknown): Accion | null {
  if (!esObjeto(x)) return null;
  switch (x.tipo) {
    case 'empezar':
    case 'girar':
    case 'cambiarCancion':
    case 'empezarPrueba':
    case 'tiempoAgotado':
    case 'nadieRoba':
    case 'siguiente':
    case 'pausar':
    case 'reanudar':
      return { tipo: x.tipo };
    case 'responder':
    case 'responderRobo': {
      const respuesta = validarRespuesta(x.respuesta);
      return respuesta ? { tipo: x.tipo, respuesta } : null;
    }
    case 'robar':
      return esTexto(x.equipoId) ? { tipo: 'robar', equipoId: x.equipoId } : null;
    case 'ajustarPuntos':
      return esTexto(x.equipoId) && esEntero(x.delta) && Math.abs(x.delta) <= 1000
        ? { tipo: 'ajustarPuntos', equipoId: x.equipoId, delta: x.delta }
        : null;
    case 'resolverEmpate':
      return x.decision === 'compartida' || x.decision === 'desempate'
        ? { tipo: 'resolverEmpate', decision: x.decision }
        : null;
    default:
      return null;
  }
}

/** Identificador numérico de una fila (canción, etc.). */
export function validarIdNumerico(x: unknown): number | null {
  return esEntero(x) && x > 0 ? x : null;
}

/**
 * Ajustes opcionales al empezar una partida. Solo se aceptan estas claves y estos tipos; los
 * rangos exactos los comprueba después `validarConfig`.
 */
export function validarConfigParcial(x: unknown): Partial<Config> | null {
  if (x === undefined || x === null) return {};
  if (!esObjeto(x)) return null;
  const r: Partial<Config> = {};
  for (const [clave, valor] of Object.entries(x)) {
    switch (clave) {
      case 'rondas':
      case 'puntosRobo':
      case 'segundosRobo':
        if (!esEntero(valor)) return null;
        r[clave] = valor;
        break;
      case 'robo':
      case 'priorizarPreferidas':
        if (typeof valor !== 'boolean') return null;
        r[clave] = valor;
        break;
      case 'pruebas': {
        if (!esObjeto(valor)) return null;
        const pruebas: Partial<Record<Prueba, Partial<AjustePrueba>>> = {};
        for (const [nombre, ajuste] of Object.entries(valor)) {
          if (!(PRUEBAS as readonly string[]).includes(nombre) || !esObjeto(ajuste)) return null;
          const parcial: Partial<AjustePrueba> = {};
          for (const [campo, v] of Object.entries(ajuste)) {
            if (campo === 'activa' && typeof v === 'boolean') parcial.activa = v;
            else if ((campo === 'puntos' || campo === 'segundos') && esEntero(v)) parcial[campo] = v;
            else return null;
          }
          pruebas[nombre as Prueba] = parcial;
        }
        r.pruebas = pruebas as Config['pruebas'];
        break;
      }
      default:
        return null;
    }
  }
  return r;
}

export { esObjeto, esTexto };
