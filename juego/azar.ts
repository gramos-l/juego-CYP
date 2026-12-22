import type { Azar } from './tipos';

/** Generador con semilla (mulberry32). Sirve para pruebas repetibles. */
export function azarConSemilla(semilla: number): Azar {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Elige un elemento al azar. La lista no puede estar vacía. */
export function elegir<T>(lista: readonly T[], azar: Azar): T {
  const indice = Math.min(Math.floor(azar() * lista.length), lista.length - 1);
  return lista[indice] as T;
}

/** Devuelve una copia barajada (Fisher-Yates). */
export function barajar<T>(lista: readonly T[], azar: Azar): T[] {
  const copia = [...lista];
  for (let i = copia.length - 1; i > 0; i--) {
    const j = Math.floor(azar() * (i + 1));
    [copia[i], copia[j]] = [copia[j] as T, copia[i] as T];
  }
  return copia;
}
