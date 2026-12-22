import { direccionesLocales } from './seguridad';

export interface EstadoRed {
  /** IPs locales del Mac entre las que se puede elegir. */
  ips: string[];
  elegida: string | null;
  puertoJugadores: number;
  /** Dirección que lleva el QR, sin el código de sala. */
  url: string | null;
  /** Se pone a true cuando la IP elegida cambió sola desde la última consulta. */
  cambio: boolean;
  /** Motivo del último cambio, para mostrarlo a la persona que lleva el Mac. */
  aviso: string | null;
}

/** Orden de preferencia: las redes domésticas habituales primero y las que suelen ser VPN o contenedores al final. */
export function puntuacionIp(ip: string): number {
  if (ip.startsWith('192.168.')) return 0;
  if (ip.startsWith('10.')) return 1;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
  if (ip.startsWith('169.254.')) return 4; // sin DHCP: casi nunca sirve
  return 3;
}

export function ordenarIps(ips: readonly string[]): string[] {
  return [...ips].sort((a, b) => puntuacionIp(a) - puntuacionIp(b) || a.localeCompare(b));
}

/**
 * Qué dirección enseña el QR. Se elige sola la más probable, pero la persona puede cambiarla;
 * si la elegida desaparece (cambio de wifi, VPN) se pasa a otra y se avisa.
 */
export class Red {
  private elegida: string | null = null;
  private manual = false;
  private aviso: string | null = null;
  private cambio = false;

  constructor(
    private readonly leerIps: () => string[] = direccionesLocales,
    private puertoJugadores = 0,
  ) {
    this.elegida = ordenarIps(this.leerIps())[0] ?? null;
  }

  fijarPuerto(puerto: number): void {
    this.puertoJugadores = puerto;
  }

  /** Refresca la lista y corrige la elección si ya no existe. Se llama al consultar. */
  private actualizar(): string[] {
    const ips = ordenarIps(this.leerIps());
    if (this.elegida !== null && !ips.includes(this.elegida)) {
      const anterior = this.elegida;
      this.elegida = ips[0] ?? null;
      this.manual = false;
      this.cambio = true;
      this.aviso = this.elegida
        ? `La dirección ${anterior} ya no está disponible. El QR usa ahora ${this.elegida}: los móviles deben escanearlo de nuevo.`
        : `La dirección ${anterior} ya no está disponible y no hay ninguna red. Conecta el Mac a la wifi.`;
    } else if (this.elegida === null && ips.length > 0 && !this.manual) {
      this.elegida = ips[0] as string;
      this.cambio = true;
      this.aviso = `Ya hay red: el QR usa ${this.elegida}.`;
    }
    return ips;
  }

  /** IPs actuales sin tocar el aviso pendiente: es lo que usan las comprobaciones de `Host`. */
  ips(): string[] {
    return ordenarIps(this.leerIps());
  }

  /**
   * Consulta el estado. Por defecto `cambio` y `aviso` se consumen: solo salen una vez, a quien
   * los pide primero (Control). Pantalla consulta con `consumir = false` para no llevárselos.
   */
  estado(consumir = true): EstadoRed {
    const ips = this.actualizar();
    const resultado: EstadoRed = {
      ips,
      elegida: this.elegida,
      puertoJugadores: this.puertoJugadores,
      url: this.elegida ? `http://${this.elegida}:${this.puertoJugadores}` : null,
      cambio: this.cambio,
      aviso: this.aviso,
    };
    if (consumir) {
      this.cambio = false;
      this.aviso = null;
    }
    return resultado;
  }

  /** Elige a mano una de las IPs disponibles. */
  elegir(ip: unknown): { ok: true } | { ok: false; error: string } {
    const ips = this.actualizar();
    if (typeof ip !== 'string' || !ips.includes(ip)) return { ok: false, error: 'Esa dirección no está disponible.' };
    this.elegida = ip;
    this.manual = true;
    this.cambio = false;
    this.aviso = null;
    return { ok: true };
  }

  /** URL completa para el QR: dirección, puerto y código de sala. */
  urlDeEntrada(codigo: string): string | null {
    const { url } = this.estado();
    return url ? `${url}/?c=${encodeURIComponent(codigo)}` : null;
  }
}
