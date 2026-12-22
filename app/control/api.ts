/** Llamadas a la API de Control. Siempre devuelven `{ ok }`; nunca lanzan por un error de red. */

export type Respuesta<T = object> = ({ ok: true } & T) | { ok: false; error: string };

async function llamar<T>(metodo: 'GET' | 'POST', ruta: string, cuerpo?: unknown): Promise<Respuesta<T>> {
  try {
    const r = await fetch(ruta, {
      method: metodo,
      ...(cuerpo !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) } : {}),
    });
    return (await r.json()) as Respuesta<T>;
  } catch {
    return { ok: false, error: 'No se puede hablar con el servidor.' };
  }
}

export const obtener = <T = object>(ruta: string) => llamar<T>('GET', ruta);
export const enviar = <T = object>(ruta: string, cuerpo: unknown = {}) => llamar<T>('POST', ruta, cuerpo);

let contador = 0;
/** Id único por pulsación: si se repite el envío, el servidor no lo cuenta dos veces. */
export const nuevoId = (): string => `c${Date.now().toString(36)}${(contador++).toString(36)}`;

export const accion = (a: Record<string, unknown>) => enviar('/api/control/accion', { id: nuevoId(), accion: a });
export const deshacer = () => enviar('/api/control/deshacer', { id: nuevoId() });
