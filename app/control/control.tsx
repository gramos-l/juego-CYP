import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { MensajeControl } from '../../servidor/juego';
import '../compartido/estilos.css';
import { Guirnalda } from '../compartido/adornos';
import { urlWs, useConexion } from '../compartido/conexion';
import { useCuenta } from '../compartido/tiempo';
import { deshacer, obtener } from './api';
import { Ajustes, type InfoRed } from './Ajustes';
import { Boda } from './Boda';
import { Canciones } from './Canciones';
import { Equipos } from './Equipos';
import { Partida } from './Partida';

type Pestana = 'partida' | 'equipos' | 'canciones' | 'boda' | 'ajustes';

const PESTANAS: Array<[Pestana, string]> = [
  ['partida', 'Partida'],
  ['equipos', 'Jugadores'],
  ['canciones', 'Canciones'],
  ['boda', 'Boda'],
  ['ajustes', 'Ajustes'],
];

const CLAVE_CONTROL = 'ruleta.control';

function useRed(): { red: InfoRed | null; aviso: string | null; descartar: () => void } {
  const [red, setRed] = useState<InfoRed | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    const leer = async () => {
      // Control es quien consume el aviso de cambio de IP: solo se enseña una vez.
      const r = await obtener<InfoRed & { aviso: string | null }>('/api/control/red');
      if (!vivo || !r.ok) return;
      setRed(r);
      if (r.aviso) setAviso(r.aviso);
    };
    void leer();
    const id = setInterval(leer, 3000);
    return () => {
      vivo = false;
      clearInterval(id);
    };
  }, []);
  return { red, aviso, descartar: () => setAviso(null) };
}

function App() {
  const { datos, recibidoEn, conectado } = useConexion<MensajeControl>(urlWs('/ws/control'));
  const cuenta = useCuenta(datos?.reloj, recibidoEn);
  const [pestana, setPestana] = useState<Pestana>('partida');
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [mostrarSiempre, setMostrarSiempre] = useState(() => localStorage.getItem(`${CLAVE_CONTROL}.mostrar`) === '1');
  const { red, aviso, descartar } = useRed();
  const temporizador = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const avisar = useCallback((texto: string) => {
    setMensaje(texto);
    clearTimeout(temporizador.current);
    temporizador.current = setTimeout(() => setMensaje(null), 5000);
  }, []);

  const cambiarMostrar = (v: boolean) => {
    setMostrarSiempre(v);
    localStorage.setItem(`${CLAVE_CONTROL}.mostrar`, v ? '1' : '0');
  };

  if (!datos) return <main style={{ padding: 24 }}><p role="status">{conectado ? 'Cargando…' : 'Conectando con el servidor…'}</p></main>;

  return (
    <>
    <Guirnalda />
    <div style={{ maxWidth: 1280, margin: '0 auto', padding: '10px 16px 24px' }}>
      <header className="fila" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
        <h1>La ruleta musical de los Rapallo · Control</h1>
        <div className="fila">
          <span className="nota" style={{ fontWeight: 800 }}>Sala <code style={{ fontSize: 17 }}>{datos.codigo}</code></span>
          <button className="sec peque" onClick={() => window.open('/pantalla', 'pantalla-ruleta', 'popup,width=1280,height=720')}>Abrir Pantalla</button>
          <button className="sec peque" disabled={!datos.puedeDeshacer} onClick={async () => { const r = await deshacer(); if (!r.ok) avisar(r.error); }}>Deshacer (⌘Z)</button>
        </div>
      </header>

      <nav className="fila" aria-label="Secciones" style={{ marginBottom: 12 }}>
        {PESTANAS.map(([id, nombre]) => (
          <button key={id} className={pestana === id ? '' : 'sec'} aria-current={pestana === id ? 'page' : undefined} onClick={() => setPestana(id)}>{nombre}</button>
        ))}
      </nav>

      {!conectado && <p className="aviso" role="alert">Sin conexión con el servidor. Reconectando…</p>}
      {aviso && (
        <p className="aviso" role="alert">
          {aviso} <button className="sec peque" onClick={descartar}>Entendido</button>
        </p>
      )}
      {mensaje && <p className="aviso info" role="status">{mensaje}</p>}

      {pestana === 'partida' && (
        <Partida datos={datos} cuenta={cuenta} mostrarSiempre={mostrarSiempre} avisar={avisar} alAbrirAjustes={() => setPestana('ajustes')} />
      )}
      {pestana === 'equipos' && <Equipos datos={datos} avisar={avisar} />}
      {pestana === 'canciones' && <Canciones avisar={avisar} />}
      {pestana === 'boda' && <Boda avisar={avisar} version={recibidoEn} />}
      {pestana === 'ajustes' && (
        <Ajustes datos={datos} red={red} avisar={avisar} mostrarSiempre={mostrarSiempre} alCambiarMostrarSiempre={cambiarMostrar} alEmpezar={() => setPestana('partida')} />
      )}
    </div>
    </>
  );
}

const estilo = document.createElement('style');
estilo.textContent = `.boton-enlace{min-height:44px;padding:6px 14px;border-radius:99px;background:#fff;color:var(--ink);box-shadow:inset 0 0 0 2px var(--ink);font-weight:800;text-decoration:none;display:inline-flex;align-items:center;font-size:15px}
nav button[aria-current=page]{background:var(--red);color:#fff;box-shadow:inset 0 0 0 2px var(--card)}`;
document.head.appendChild(estilo);

createRoot(document.getElementById('raiz')!).render(<StrictMode><App /></StrictMode>);
