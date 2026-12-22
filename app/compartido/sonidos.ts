/*
 * Sonidos sintetizados con WebAudio: son propios (sin archivos ni licencias) y funcionan sin internet.
 * Solo los reproduce el Mac (la ventana Pantalla); los móviles no hacen ruido.
 */

export type Sonido = 'giro' | 'tic' | 'fin' | 'acierto' | 'fallo' | 'victoria';

const CLAVE = 'ruleta.sonido';

export interface AjustesSonido {
  volumen: number;
  silencio: boolean;
}

export function leerAjustes(): AjustesSonido {
  try {
    const bruto = JSON.parse(localStorage.getItem(CLAVE) ?? '{}') as Partial<AjustesSonido>;
    const volumen = typeof bruto.volumen === 'number' ? Math.min(1, Math.max(0, bruto.volumen)) : 0.7;
    return { volumen, silencio: bruto.silencio === true };
  } catch {
    return { volumen: 0.7, silencio: false };
  }
}

export function guardarAjustes(ajustes: AjustesSonido): void {
  localStorage.setItem(CLAVE, JSON.stringify(ajustes));
}

type Nota = { frecuencia: number; inicio: number; duracion: number; tipo?: OscillatorType; volumen?: number };

const PARTITURAS: Record<Sonido, Nota[]> = {
  tic: [{ frecuencia: 880, inicio: 0, duracion: 0.09, tipo: 'square', volumen: 0.5 }],
  fin: [
    { frecuencia: 196, inicio: 0, duracion: 0.35, tipo: 'sawtooth' },
    { frecuencia: 147, inicio: 0.35, duracion: 0.5, tipo: 'sawtooth' },
  ],
  acierto: [523.25, 659.25, 783.99, 1046.5].map((frecuencia, i) => ({ frecuencia, inicio: i * 0.11, duracion: 0.22, tipo: 'triangle' as const })),
  fallo: [
    { frecuencia: 311, inicio: 0, duracion: 0.22, tipo: 'square', volumen: 0.5 },
    { frecuencia: 233, inicio: 0.22, duracion: 0.45, tipo: 'square', volumen: 0.5 },
  ],
  victoria: [523.25, 659.25, 783.99, 659.25, 783.99, 1046.5, 1318.5].map((frecuencia, i) => ({
    frecuencia,
    inicio: i * 0.16,
    duracion: i === 6 ? 0.9 : 0.2,
    tipo: 'triangle' as const,
  })),
  // Chasquidos que se van espaciando: la ruleta frenando.
  giro: Array.from({ length: 22 }, (_, i) => ({ frecuencia: 1200 - i * 15, inicio: 0.055 * i + 0.0016 * i * i, duracion: 0.03, tipo: 'square' as const, volumen: 0.25 })),
};

export class Sonidos {
  private contexto: AudioContext | null = null;
  private ajustes = leerAjustes();

  /** Los navegadores solo dejan sonar tras un gesto de la persona: se llama desde un clic. */
  async desbloquear(): Promise<boolean> {
    if (!this.contexto) {
      const Contexto = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Contexto) return false;
      this.contexto = new Contexto();
    }
    if (this.contexto.state === 'suspended') await this.contexto.resume();
    return this.contexto.state === 'running';
  }

  get desbloqueado(): boolean {
    return this.contexto?.state === 'running';
  }

  recargarAjustes(): void {
    this.ajustes = leerAjustes();
  }

  reproducir(sonido: Sonido): void {
    const contexto = this.contexto;
    if (!contexto || contexto.state !== 'running' || this.ajustes.silencio || this.ajustes.volumen <= 0) return;
    const ahora = contexto.currentTime;
    for (const nota of PARTITURAS[sonido]) {
      const oscilador = contexto.createOscillator();
      const ganancia = contexto.createGain();
      const pico = 0.3 * this.ajustes.volumen * (nota.volumen ?? 1);
      oscilador.type = nota.tipo ?? 'sine';
      oscilador.frequency.value = nota.frecuencia;
      ganancia.gain.setValueAtTime(0.0001, ahora + nota.inicio);
      ganancia.gain.exponentialRampToValueAtTime(pico, ahora + nota.inicio + 0.01);
      ganancia.gain.exponentialRampToValueAtTime(0.0001, ahora + nota.inicio + nota.duracion);
      oscilador.connect(ganancia).connect(contexto.destination);
      oscilador.start(ahora + nota.inicio);
      oscilador.stop(ahora + nota.inicio + nota.duracion + 0.05);
    }
  }
}
