import belen from './belen.svg';

/** Portal de Belén con la estrella de Oriente, los Reyes Magos y los pastores. */
export function Belen() {
  return (
    <img
      className="belen"
      src={belen}
      alt="Belén: la Virgen María, San José y el Niño Jesús en el portal, bajo la estrella de Oriente, con los Reyes Magos, un pastor y sus ovejas"
    />
  );
}

/** Tira de abeto, acebo y luces. */
export function Guirnalda() {
  return <div className="guirnalda" aria-hidden="true" />;
}

/** Estrella de Oriente que marca la prueba en la ruleta. */
export function EstrellaAguja() {
  return (
    <svg className="aguja" viewBox="0 0 48 62" aria-hidden="true">
      <path d="M18 24L24 62L30 24Z" fill="#fff8e8" />
      <path
        d="M24.0 1.0L26.7 17.5L34.1 13.9L30.5 21.3L47.0 24.0L30.5 26.7L34.1 34.1L26.7 30.5L24.0 47.0L21.3 30.5L13.9 34.1L17.5 26.7L1.0 24.0L17.5 21.3L13.9 13.9L21.3 17.5Z"
        fill="#ffd968"
        stroke="#8a5a22"
        strokeWidth="1.5"
      />
    </svg>
  );
}
