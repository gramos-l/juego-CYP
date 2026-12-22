import { timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';

/** Direcciones IPv4 de esta máquina en redes locales (no loopback). */
export function direccionesLocales(): string[] {
  const resultado: string[] = [];
  for (const interfaces of Object.values(networkInterfaces())) {
    for (const i of interfaces ?? []) {
      if (i.family === 'IPv4' && !i.internal) resultado.push(i.address);
    }
  }
  return resultado;
}

/**
 * Hosts que el servidor acepta en la cabecera `Host`. Cualquier otro (por ejemplo un dominio
 * que apunte a esta IP) se rechaza: así se evita el "DNS rebinding".
 */
export function hostsPermitidos(puerto: number, ips: readonly string[]): Set<string> {
  const nombres = ['127.0.0.1', 'localhost', ...ips];
  return new Set(nombres.map((n) => `${n}:${puerto}`));
}

export function hostValido(host: string | undefined, permitidos: ReadonlySet<string>): boolean {
  return host !== undefined && permitidos.has(host.toLowerCase());
}

/**
 * `Origin` de una petición del navegador. Si no hay (herramientas que no son un navegador,
 * o peticiones de la misma página) se acepta; si lo hay, debe ser uno de nuestros hosts.
 */
export function origenValido(origen: string | undefined, permitidos: ReadonlySet<string>): boolean {
  if (origen === undefined) return true;
  try {
    const url = new URL(origen);
    if (url.protocol !== 'http:') return false;
    return permitidos.has(url.host.toLowerCase());
  } catch {
    return false;
  }
}

/** Compara dos textos sin que el tiempo que tarda delate cuántos caracteres coinciden. */
export function codigoCoincide(recibido: unknown, esperado: string): boolean {
  if (typeof recibido !== 'string') return false;
  const a = Buffer.from(recibido.trim().toUpperCase());
  const b = Buffer.from(esperado.toUpperCase());
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Limitador de frecuencia por clave (normalmente la IP): cubo de fichas.
 * `capacidad` es la ráfaga permitida y `porSegundo` la velocidad a la que se recupera.
 */
export class Limitador {
  private readonly cubos = new Map<string, { fichas: number; ultima: number }>();

  constructor(
    private readonly capacidad: number,
    private readonly porSegundo: number,
    private readonly ahora: () => number = Date.now,
  ) {}

  /** true si se permite; false si hay que rechazar. */
  permitir(clave: string, coste = 1): boolean {
    const ahora = this.ahora();
    const cubo = this.cubos.get(clave) ?? { fichas: this.capacidad, ultima: ahora };
    const transcurrido = (ahora - cubo.ultima) / 1000;
    cubo.fichas = Math.min(this.capacidad, cubo.fichas + transcurrido * this.porSegundo);
    cubo.ultima = ahora;
    const permitido = cubo.fichas >= coste;
    if (permitido) cubo.fichas -= coste;
    this.cubos.set(clave, cubo);
    if (this.cubos.size > 5000) this.limpiar(ahora);
    return permitido;
  }

  /** Fichas disponibles ahora, sin gastar ninguna. */
  disponibles(clave: string): number {
    const cubo = this.cubos.get(clave);
    if (!cubo) return this.capacidad;
    const transcurrido = (this.ahora() - cubo.ultima) / 1000;
    return Math.min(this.capacidad, cubo.fichas + transcurrido * this.porSegundo);
  }

  /** Borra los cubos ya llenos para que el mapa no crezca sin límite. */
  private limpiar(ahora: number): void {
    for (const [clave, cubo] of this.cubos) {
      if (cubo.fichas + ((ahora - cubo.ultima) / 1000) * this.porSegundo >= this.capacidad) this.cubos.delete(clave);
    }
  }
}
