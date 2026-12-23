import { useEffect, useState } from 'react';
import { PRUEBAS, type Prueba } from '../../juego';
import type { MensajeControl } from '../../servidor/juego';
import { INFO_PRUEBA } from '../compartido/pruebas';
import { guardarAjustes, leerAjustes } from '../compartido/sonidos';
import { enviar, obtener } from './api';
import { AjustesSpotify } from './Spotify';

export interface InfoRed {
  ips: string[];
  elegida: string | null;
  url: string | null;
  puertoJugadores: number;
  conectados: number;
}

interface Props {
  datos: MensajeControl;
  red: InfoRed | null;
  avisar: (t: string) => void;
  mostrarSiempre: boolean;
  alCambiarMostrarSiempre: (valor: boolean) => void;
  alEmpezar: () => void;
}

type AjustePrueba = { activa: boolean; puntos: number; segundos: number };

export function Ajustes({ datos, red, avisar, mostrarSiempre, alCambiarMostrarSiempre, alEmpezar }: Props) {
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <Tele />
      <NuevaPartida datos={datos} avisar={avisar} alEmpezar={alEmpezar} />
      <Conexion red={red} avisar={avisar} jugadores={datos.jugadores.length} />
      <AjustesSpotify avisar={avisar} />
      <Sonido />
      <section className="tarjeta">
        <h2 className="grande" style={{ fontSize: 24 }}>Una sola pantalla</h2>
        <label className="fila" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={mostrarSiempre} onChange={(e) => alCambiarMostrarSiempre(e.target.checked)} />
          Enseñar siempre la canción en Control
        </label>
        <p className="nota">Si la tele muestra una copia de esta pantalla, déjalo apagado: la canción solo se ve mientras mantienes pulsado el botón.</p>
      </section>
      <Datos avisar={avisar} />
      <section className="tarjeta">
        <h2 className="grande" style={{ fontSize: 24 }}>Salir</h2>
        <p className="nota">Cierra los puertos de los móviles y guarda todo. Para volver, abre «La Ruleta».</p>
        <button className="mal" onClick={() => window.confirm('¿Cerrar La Ruleta? La partida queda guardada.') && void enviar('/api/control/salir')}>Salir de La Ruleta</button>
      </section>
    </div>
  );
}

function Tele() {
  return (
    <section className="tarjeta">
      <h2 className="grande" style={{ fontSize: 24 }}>La tele</h2>
      <button onClick={() => window.open('/pantalla', 'pantalla-ruleta', 'popup,width=1280,height=720')}>Abrir la Pantalla</button>
      <ol style={{ paddingLeft: 22 }}>
        <li>Conecta la tele por HDMI o AirPlay.</li>
        <li>En Ajustes del Sistema → Pantallas, elige <b>«Usar como pantalla ampliada»</b>. Si se duplica, la tele enseñaría esta pantalla y la canción se vería.</li>
        <li>Arrastra la ventana «Pantalla» a la tele y ponla a pantalla completa (botón verde, o Control + Cmd + F).</li>
        <li>Pulsa «Activar sonido» una vez en esa ventana.</li>
      </ol>
    </section>
  );
}

function NuevaPartida({ datos, avisar, alEmpezar }: { datos: MensajeControl; avisar: (t: string) => void; alEmpezar: () => void }) {
  const actual = datos.equipos.map((e) => e.nombre);
  const [equipos, setEquipos] = useState<string[]>(actual.length >= 2 ? actual : ['Equipo 1', 'Equipo 2', 'Equipo 3', 'Equipo 4']);
  const [rondas, setRondas] = useState(datos.totalRondas);
  const [robo, setRobo] = useState(datos.config.robo);
  const [puntosRobo, setPuntosRobo] = useState(datos.config.puntosRobo);
  const [priorizar, setPriorizar] = useState(false);
  const [pruebas, setPruebas] = useState<Record<Prueba, AjustePrueba>>({
    cronologia: { activa: true, puntos: 2, segundos: 30 },
    artista: { activa: true, puntos: 1, segundos: 20 },
    titulo: { activa: true, puntos: 1, segundos: 20 },
    decada: { activa: true, puntos: 1, segundos: 15 },
    continua: { activa: true, puntos: 2, segundos: 25 },
  });
  const ninguna = !PRUEBAS.some((p) => pruebas[p].activa);
  const enCurso = datos.fase !== 'INICIO';

  const cambiarNumero = (n: number) =>
    setEquipos((previo) => Array.from({ length: n }, (_, i) => previo[i] ?? `Equipo ${i + 1}`));

  const empezar = async () => {
    if (enCurso && !window.confirm('Hay una partida empezada. Se guardará una copia y empezará una nueva. ¿Seguir?')) return;
    const r = await enviar('/api/control/partida/nueva', {
      equipos,
      config: { rondas, robo, puntosRobo, priorizarPreferidas: priorizar, pruebas },
    });
    if (r.ok) alEmpezar();
    else avisar(r.error);
  };

  return (
    <section className="tarjeta" style={{ display: 'grid', gap: 12 }}>
      <h2 className="grande" style={{ fontSize: 24 }}>Partida nueva</h2>
      <div className="fila">
        <label>Equipos
          <select value={equipos.length} onChange={(e) => cambiarNumero(Number(e.target.value))} style={{ width: 90 }}>
            {[2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n}>{n}</option>)}
          </select>
        </label>
        <label>Rondas
          <input type="number" min={1} max={30} value={rondas} onChange={(e) => setRondas(Number(e.target.value))} style={{ width: 90 }} />
        </label>
      </div>
      <div style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
        {equipos.map((nombre, i) => (
          <label key={i}>Equipo {i + 1}
            <input value={nombre} maxLength={30} onChange={(e) => setEquipos((p) => p.map((n, j) => (j === i ? e.target.value : n)))} />
          </label>
        ))}
      </div>

      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend style={{ fontWeight: 800 }}>Pruebas</legend>
        {PRUEBAS.map((p) => (
          <div key={p} className="fila" style={{ marginTop: 6 }}>
            <label className="fila" style={{ flex: '1 1 190px', cursor: 'pointer' }}>
              <input type="checkbox" checked={pruebas[p].activa} onChange={(e) => setPruebas((x) => ({ ...x, [p]: { ...x[p], activa: e.target.checked } }))} />
              <span><span aria-hidden="true">{INFO_PRUEBA[p].icono}</span> {INFO_PRUEBA[p].nombre}</span>
            </label>
            <label className="fila">Puntos
              <input type="number" min={0} max={20} value={pruebas[p].puntos} style={{ width: 74 }} onChange={(e) => setPruebas((x) => ({ ...x, [p]: { ...x[p], puntos: Number(e.target.value) } }))} />
            </label>
            <label className="fila">Segundos
              <input type="number" min={5} max={300} value={pruebas[p].segundos} style={{ width: 84 }} onChange={(e) => setPruebas((x) => ({ ...x, [p]: { ...x[p], segundos: Number(e.target.value) } }))} />
            </label>
          </div>
        ))}
        {ninguna && <p className="aviso" role="alert">Tiene que haber al menos una prueba activa.</p>}
      </fieldset>

      <label className="fila" style={{ cursor: 'pointer' }}>
        <input type="checkbox" checked={robo} onChange={(e) => setRobo(e.target.checked)} />
        Permitir el robo
        <input type="number" min={0} max={10} value={puntosRobo} disabled={!robo} onChange={(e) => setPuntosRobo(Number(e.target.value))} style={{ width: 74 }} aria-label="Puntos del robo" /> puntos
      </label>
      <label className="fila" style={{ cursor: 'pointer' }}>
        <input type="checkbox" checked={priorizar} onChange={(e) => setPriorizar(e.target.checked)} />
        Priorizar canciones con enlace directo o audio propio
      </label>
      <div><button disabled={ninguna} onClick={() => void empezar()}>Empezar partida nueva</button></div>
    </section>
  );
}

function Conexion({ red, avisar, jugadores }: { red: InfoRed | null; avisar: (t: string) => void; jugadores: number }) {
  if (!red) return null;
  return (
    <section className="tarjeta" style={{ display: 'grid', gap: 8 }}>
      <h2 className="grande" style={{ fontSize: 24 }}>Conexión de los móviles</h2>
      <p style={{ margin: 0 }}>Dirección: <b>{red.url?.replace('http://', '') ?? 'sin red'}</b></p>
      {red.ips.length > 1 && (
        <label>Si el Mac tiene varias redes o una VPN, elige la de la wifi de la fiesta
          <select value={red.elegida ?? ''} onChange={async (e) => { const r = await enviar('/api/control/red/elegir', { ip: e.target.value }); if (!r.ok) avisar(r.error); }}>
            {red.ips.map((ip) => <option key={ip}>{ip}</option>)}
          </select>
        </label>
      )}
      <p style={{ margin: 0 }}>Móviles conectados ahora: <b>{red.conectados}</b> · Jugadores registrados: <b>{jugadores}</b></p>
      {red.conectados === 0 && (
        <div className="aviso info">
          <b>Si no entra ningún móvil, revisa:</b>
          <ul>
            <li>Que el móvil y el Mac estén en la <b>misma wifi</b>.</li>
            <li>Que macOS haya permitido a Node aceptar conexiones entrantes (aparece un aviso la primera vez: pulsa «Permitir»).</li>
            <li>Que no sea una wifi de invitados: muchas aíslan los dispositivos entre sí. Usa otra red o el punto de acceso del móvil.</li>
            <li>Que la dirección de arriba sea la de la wifi y no la de una VPN.</li>
          </ul>
        </div>
      )}
    </section>
  );
}

function Sonido() {
  const [ajustes, setAjustes] = useState(leerAjustes);
  const cambiar = (nuevo: typeof ajustes) => {
    setAjustes(nuevo);
    guardarAjustes(nuevo); // la ventana Pantalla lo recoge sola
  };
  return (
    <section className="tarjeta">
      <h2 className="grande" style={{ fontSize: 24 }}>Sonido de los efectos</h2>
      <p className="nota">Suena en el Mac (ventana Pantalla), no en los móviles.</p>
      <div className="fila">
        <label className="fila" style={{ flex: '1 1 220px' }}>Volumen
          <input type="range" min={0} max={1} step={0.05} value={ajustes.volumen} onChange={(e) => cambiar({ ...ajustes, volumen: Number(e.target.value) })} />
        </label>
        <label className="fila" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={ajustes.silencio} onChange={(e) => cambiar({ ...ajustes, silencio: e.target.checked })} /> Silencio
        </label>
      </div>
    </section>
  );
}

function Datos({ avisar }: { avisar: (t: string) => void }) {
  const [copias, setCopias] = useState<string[]>([]);
  const [escrito, setEscrito] = useState('');
  const cargar = async () => {
    const r = await obtener<{ copias: { nombre: string }[] }>('/api/control/copias');
    if (r.ok) setCopias(r.copias.map((c) => c.nombre));
  };
  useEffect(() => void cargar(), []);

  return (
    <section className="tarjeta" style={{ display: 'grid', gap: 10 }}>
      <h2 className="grande" style={{ fontSize: 24 }}>Copias de seguridad</h2>
      <p className="nota">Se hace una copia al empezar cada partida y se guardan las 10 últimas.</p>
      <div><button className="sec" onClick={async () => { const r = await enviar('/api/control/copias/crear'); if (!r.ok) avisar(r.error); else avisar('Copia creada.'); await cargar(); }}>Crear una copia ahora</button></div>
      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 6 }}>
        {copias.map((nombre) => (
          <li key={nombre} className="fila" style={{ justifyContent: 'space-between' }}>
            <code style={{ overflowWrap: 'anywhere' }}>{nombre.replace(/^ruleta-|\.sqlite$/g, '')}</code>
            <button
              className="sec peque"
              onClick={async () => {
                if (!window.confirm('¿Restaurar esta copia? Antes se guarda el estado actual por si te arrepientes.')) return;
                const r = await enviar('/api/control/copias/restaurar', { nombre });
                avisar(r.ok ? 'Copia restaurada.' : r.error);
                await cargar();
              }}
            >Restaurar</button>
          </li>
        ))}
        {copias.length === 0 && <li className="nota">Todavía no hay copias.</li>}
      </ul>

      <h3 style={{ marginTop: 10 }}>Borrar todos los datos</h3>
      <p className="nota">Se borran: la partida, los jugadores, las fotos, las copias de seguridad y las canciones que hayas añadido o editado (vuelve la lista inicial). <b>No</b> se toca la carpeta de música propia. No se puede deshacer.</p>
      <div className="fila">
        <label>Escribe BORRAR para confirmar<input value={escrito} onChange={(e) => setEscrito(e.target.value)} autoComplete="off" /></label>
        <button className="mal" disabled={escrito !== 'BORRAR'} style={{ alignSelf: 'end' }} onClick={async () => {
          const r = await enviar('/api/control/borrar-todo', { confirmacion: escrito });
          avisar(r.ok ? 'Datos borrados.' : r.error);
          setEscrito('');
          await cargar();
        }}>Borrar todo</button>
      </div>
    </section>
  );
}
