import { useEffect, useState } from 'react';

/*
 * Intro de la Pantalla: cuatro ilustraciones que cuentan la historia antes de abrir la sala.
 * Las imágenes viven en app/intro/imagenes/ (1.jpg … 4.jpg) y NO se suben a git, porque retratan
 * a los novios y a la familia y el repositorio es público. Si faltan, la intro no se muestra.
 * import.meta.glob devuelve un objeto vacío cuando no hay archivos, así que el build no falla.
 */
const archivos = import.meta.glob<string>('./imagenes/*.jpg', { eager: true, query: '?url', import: 'default' });
const IMAGENES = Object.keys(archivos)
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  .map((ruta) => archivos[ruta] as string);

const TEXTOS = [
  'Se dieron el «sí, quiero»…',
  '…pero en el banquete algo no sonaba bien.',
  'El DJ tiene un plan, y tú estás dentro.',
  '¡Que empiece la fiesta!',
];
const SEGUNDOS_POR_IMAGEN = 7;

export const hayIntro = IMAGENES.length > 0;

export function Intro({ alTerminar }: { alTerminar: () => void }) {
  const [indice, setIndice] = useState(0);
  const ultima = indice >= IMAGENES.length - 1;

  useEffect(() => {
    const t = setTimeout(() => (ultima ? alTerminar() : setIndice((i) => i + 1)), SEGUNDOS_POR_IMAGEN * 1000);
    return () => clearTimeout(t);
  }, [indice, ultima, alTerminar]);

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => {
      if (e.key === 'Escape') alTerminar();
      if (e.key === 'ArrowRight' || e.key === ' ') (ultima ? alTerminar() : setIndice((i) => i + 1));
      if (e.key === 'ArrowLeft') setIndice((i) => Math.max(0, i - 1));
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [ultima, alTerminar]);

  return (
    <div className="intro" role="region" aria-label="Introducción del juego">
      {IMAGENES.map((url, i) => (
        <figure key={url} className={`diapo${i === indice ? ' activa' : ''}`} aria-hidden={i !== indice}>
          <div className="diapo-fondo" style={{ backgroundImage: `url(${url})` }} />
          <img src={url} alt="" />
        </figure>
      ))}
      <p className="intro-texto" key={indice} aria-live="polite">{TEXTOS[indice] ?? ''}</p>
      <div className="intro-barra" aria-hidden="true">
        {IMAGENES.map((_, i) => <i key={i} className={i < indice ? 'hecha' : i === indice ? 'ahora' : ''} style={{ animationDuration: `${SEGUNDOS_POR_IMAGEN}s` }} />)}
      </div>
      <button className="peque sec intro-saltar" onClick={alTerminar}>Saltar intro (Esc)</button>
    </div>
  );
}
