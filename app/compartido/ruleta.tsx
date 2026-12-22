import { useEffect, useRef, useState } from 'react';
import type { Prueba } from '../../juego';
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

  useEffect(() => {
    if (objetivo === null) {
      ultimo.current = null;
      return;
    }
    const indice = pruebas.indexOf(objetivo);
    if (indice < 0 || ultimo.current === objetivo + String(animar)) return;
    ultimo.current = objetivo + String(animar);
    const base = gradosParaSector(indice, pruebas.length);
    setGiro((anterior) => {
      if (!animar) return { grados: base, animado: false };
      // Siempre hacia delante: se queda en la misma vuelta y suma varias más.
      let siguiente = anterior.grados - (anterior.grados % 360) + 360 * VUELTAS_EXTRA + base;
      if (siguiente < anterior.grados + 720) siguiente += 360;
      return { grados: siguiente, animado: true };
    });
  }, [objetivo, animar, pruebas]);

  const ancho = 360 / pruebas.length;
  return (
    <div className="ruleta">
      <div className="aguja" aria-hidden="true" />
      <svg viewBox="0 0 400 400" role="img" aria-label={`Ruleta de pruebas: ${pruebas.map((p) => INFO_PRUEBA[p].nombre).join(', ')}`}>
        <g
          className="disco"
          style={{
            transform: `rotate(${giro.grados}deg)`,
            transition: giro.animado ? `transform ${DURACION_GIRO_MS}ms cubic-bezier(.12,.7,.1,1)` : 'none',
          }}
        >
          <circle cx="200" cy="200" r="198" fill="#17130f" />
          {[192, 186, 180].map((r) => (
            <circle key={r} cx="200" cy="200" r={r} fill="none" stroke="#4a423a" />
          ))}
          {pruebas.map((p, i) => {
            const info = INFO_PRUEBA[p];
            return (
              <g key={p}>
                {pruebas.length > 1 ? (
                  <path
                    d={`M200 200L${punto(174, i * ancho)}A174 174 0 ${ancho > 180 ? 1 : 0} 1 ${punto(174, (i + 1) * ancho)}Z`}
                    fill={info.color}
                    stroke="#17130f"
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
                  fontFamily="'Lilita One', sans-serif"
                  fontSize="23"
                  fill={info.tinta}
                >
                  {info.icono} {info.corto}
                </text>
              </g>
            );
          })}
          <circle cx="200" cy="200" r="34" fill="#fff8e4" stroke="#17130f" strokeWidth="3" />
          <circle cx="200" cy="200" r="6" fill="#17130f" />
        </g>
      </svg>
    </div>
  );
}
