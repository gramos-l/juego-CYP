import { useEffect, useRef, useState } from 'react';
import type { Prueba } from '../../juego';
import { EstrellaAguja } from './adornos';
import corona from './corona.svg';
import { INFO_PRUEBA } from './pruebas';

export const DURACION_GIRO_MS = 3600;
const VUELTAS_EXTRA = 5;

/** Punto a `r` del centro y `grados` en sentido horario desde arriba. */
function punto(r: number, grados: number): string {
  const rad = (grados * Math.PI) / 180;
  return `${(200 + r * Math.sin(rad)).toFixed(2)} ${(200 - r * Math.cos(rad)).toFixed(2)}`;
}

/** Cuántos grados hay que girar el disco para dejar el centro del sector `indice` bajo la aguja. */
export function gradosParaSector(indice: number, total: number): number {
  const ancho = 360 / total;
  return (360 - (indice * ancho + ancho / 2)) % 360;
}

/**
 * Cuándo animar la ruleta y cuándo enseñar el nombre de la prueba. Solo se anima al pasar de TURNO a
 * GIRANDO; quien llega a mitad (un móvil que se reconecta) ve el resultado directamente. Todas las pantallas
 * reciben la misma prueba del servidor, así que la ruleta para en el mismo sector en la tele y en los móviles.
 */
export function useGiro(fase: string | undefined): { animar: boolean; revelada: boolean } {
  const anterior = useRef<string | undefined>(undefined);
  const [estado, setEstado] = useState({ animar: false, revelada: true });
  const temporizador = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    const antes = anterior.current;
    anterior.current = fase;
    if (antes === fase) return;
    clearTimeout(temporizador.current);
    if (fase === 'GIRANDO' && antes === 'TURNO') {
      setEstado({ animar: true, revelada: false });
      temporizador.current = setTimeout(() => setEstado({ animar: true, revelada: true }), DURACION_GIRO_MS);
    } else {
      setEstado({ animar: false, revelada: true });
    }
  }, [fase]);
  useEffect(() => () => clearTimeout(temporizador.current), []);
  return estado;
}

interface Props {
  pruebas: readonly Prueba[];
  /** Prueba que ha elegido el servidor. El disco gira hasta dejarla bajo la aguja. */
  objetivo: Prueba | null;
  /** true cuando acaba de salir (hay que animar); false si solo se está recuperando la vista. */
  animar: boolean;
}

export function Ruleta({ pruebas, objetivo, animar }: Props) {
  const [giro, setGiro] = useState({ grados: 0, animado: false });
  const ultimo = useRef<string | null>(null);
  const fotograma = useRef(0);

  useEffect(() => {
    if (objetivo === null) {
      ultimo.current = null;
      return;
    }
    const indice = pruebas.indexOf(objetivo);
    if (indice < 0 || ultimo.current === objetivo + String(animar)) return;
    ultimo.current = objetivo + String(animar);
    const base = gradosParaSector(indice, pruebas.length);
    if (!animar) {
      setGiro({ grados: base, animado: false });
      return;
    }
    // Dos fotogramas de espera: si la ruleta acaba de aparecer (en el móvil sale justo al girar), el navegador
    // tiene que pintar antes la posición de partida; si no, no hay nada desde lo que animar y salta al final.
    // No se cancela al repetirse el efecto (pruebas llega como array nuevo en cada mensaje), solo al desmontar.
    fotograma.current = requestAnimationFrame(() => {
      fotograma.current = requestAnimationFrame(() =>
        setGiro((anterior) => {
          // Siempre hacia delante: se queda en la misma vuelta y suma varias más.
          let siguiente = anterior.grados - (anterior.grados % 360) + 360 * VUELTAS_EXTRA + base;
          if (siguiente < anterior.grados + 720) siguiente += 360;
          return { grados: siguiente, animado: true };
        }),
      );
    });
  }, [objetivo, animar, pruebas]);
  useEffect(() => () => cancelAnimationFrame(fotograma.current), []);

  const ancho = 360 / pruebas.length;
  return (
    <div className="ruleta">
      <EstrellaAguja />
      <svg className="rueda" viewBox="0 0 400 400" role="img" aria-label={`Ruleta de pruebas: ${pruebas.map((p) => INFO_PRUEBA[p].nombre).join(', ')}`}>
        <g
          className="disco"
          style={{
            transform: `rotate(${giro.grados}deg)`,
            transition: giro.animado ? `transform ${DURACION_GIRO_MS}ms cubic-bezier(.12,.7,.1,1)` : 'none',
          }}
        >
          <image href={corona} x="-12" y="-12" width="424" height="424" />
          {pruebas.map((p, i) => {
            const info = INFO_PRUEBA[p];
            return (
              <g key={p}>
                {pruebas.length > 1 ? (
                  <path
                    d={`M200 200L${punto(174, i * ancho)}A174 174 0 ${ancho > 180 ? 1 : 0} 1 ${punto(174, (i + 1) * ancho)}Z`}
                    fill={info.color}
                    stroke="#fff8e8"
                    strokeWidth="3"
                  />
                ) : (
                  <circle cx="200" cy="200" r="174" fill={info.color} />
                )}
                <text
                  transform={`rotate(${i * ancho + ancho / 2 - 90} 200 200)`}
                  x="314"
                  y="208"
                  textAnchor="middle"
                  fontFamily="'Berkshire Swash', sans-serif"
                  fontSize="19"
                  fill={info.tinta}
                >
                  {info.corto.split('\n').map((linea, n, lineas) => (
                    <tspan key={n} x="314" dy={n === 0 ? `${-(lineas.length - 1) * 0.55}em` : '1.1em'}>{linea}</tspan>
                  ))}
                </text>
              </g>
            );
          })}
          <circle cx="200" cy="200" r="34" fill="#fff8e8" stroke="#b3202a" strokeWidth="5" />
          <circle cx="200" cy="200" r="6" fill="#b3202a" />
        </g>
      </svg>
    </div>
  );
}
