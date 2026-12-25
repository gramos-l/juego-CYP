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
      <Pantalla avisar={avisar} />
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

type Formato = 'auto' | 'tele' | 'ipad';
const FORMATOS: Array<[Formato, string, string]> = [
  ['tele', 'Tele', 'Alargada (16:9), con el marcador a la derecha. Se abre en una ventana del Mac.'],
  ['ipad', 'iPad', 'Más cuadrada (4:3), con el marcador abajo y letra más grande. Se abre en el iPad con el QR.'],
  ['auto', 'Automático', 'Cada pantalla elige sola por su forma.'],
];

/** Dónde se ve la Pantalla: la tele (ventana del Mac) o un iPad por la wifi, y con qué colocación. */
function Pantalla({ avisar }: { avisar: (t: string) => void }) {
  const [info, setInfo] = useState<{ formato: Formato; url: string | null } | null>(null);
  const leer = async () => {
    const r = await obtener<{ formato: Formato; url: string | null }>('/api/control/pantalla');
    if (r.ok) setInfo({ formato: r.formato, url: r.url });
  };
  useEffect(() => {
    void leer();
    const id = setInterval(() => void leer(), 5000); // la dirección cambia si el Mac cambia de wifi
    return () => clearInterval(id);
  }, []);
  const elegir = async (formato: Formato) => {
    const r = await enviar('/api/control/pantalla/formato', { formato });
    if (!r.ok) avisar(r.error);
    await leer();
  };
  // Ventana del tamaño de cada aparato para ver cómo queda sin tenerlo delante.
  const vistaPrevia = (ancho: number, alto: number) => window.open('/pantalla', `vista-${ancho}`, `popup,width=${ancho},height=${alto}`);

  return (
    <section className="tarjeta" style={{ display: 'grid', gap: 12 }}>
      <h2 className="grande" style={{ fontSize: 24 }}>Pantalla</h2>
      <div>
        <b>¿Dónde se ve la Pantalla?</b>
        <div className="fila" role="group" aria-label="Dónde se ve la Pantalla" style={{ marginTop: 6 }}>
          {FORMATOS.map(([id, nombre]) => (
            <button key={id} className={info?.formato === id ? '' : 'sec'} aria-pressed={info?.formato === id} onClick={() => void elegir(id)}>
              {info?.formato === id ? '✓ ' : ''}{nombre}
            </button>
          ))}
        </div>
        <p className="nota">{FORMATOS.find(([id]) => id === info?.formato)?.[2] ?? ''} Cambia al momento en todas las pantallas abiertas.</p>
        <div className="fila">
          <button className="sec peque" onClick={() => vistaPrevia(1194, 834)}>Ver cómo queda en un iPad</button>
          <button className="sec peque" onClick={() => vistaPrevia(1280, 720)}>Ver cómo queda en la tele</button>
        </div>
      </div>

      {/* Lo que hace falta para el formato elegido. En automático se enseñan los dos, plegados. */}
      {info?.formato === 'ipad' && <EnIpad url={info.url} />}
      {info?.formato === 'tele' && <EnTele />}
      {info?.formato === 'auto' && (
        <>
          <details>
            <summary style={{ fontWeight: 800, minHeight: 44, paddingTop: 9 }}>Abrir en el iPad (QR)</summary>
            <EnIpad url={info.url} />
          </details>
          <details>
            <summary style={{ fontWeight: 800, minHeight: 44, paddingTop: 9 }}>Abrir en la tele</summary>
            <EnTele />
          </details>
        </>
      )}
    </section>
  );
}

/** QR con la llave: el iPad lo escanea y abre la Pantalla directamente, sin pasar por el Mac. */
function EnIpad({ url }: { url: string | null }) {
  if (!url) return <p className="aviso">El Mac no está en ninguna wifi: conéctalo para poder abrir la Pantalla en el iPad.</p>;
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div className="fila" style={{ alignItems: 'start', gap: 16 }}>
        <img src={`/api/control/pantalla/qr.svg?u=${encodeURIComponent(url)}`} alt="Código QR para abrir la Pantalla en el iPad" style={{ width: 240, height: 240, background: '#fff', borderRadius: 12, padding: 8 }} />
        <ol style={{ paddingLeft: 22, margin: 0, flex: 1, minWidth: 240 }}>
          <li>Conecta el iPad a la misma wifi que el Mac.</li>
          <li>Escanea este QR con la cámara del iPad: se abre la Pantalla directamente.</li>
          <li>En Safari, toca Compartir → <b>«Añadir a pantalla de inicio»</b> y ábrela desde ahí: se ve a pantalla completa, sin barras.</li>
          <li>Pon el iPad en horizontal y toca «Activar sonido».</li>
          <li>En Ajustes → Pantalla y brillo → Bloqueo automático, elige <b>«Nunca»</b>, y déjalo enchufado.</li>
        </ol>
      </div>
      <p className="nota">Este QR es solo para la Pantalla: no lo enseñes a los invitados. Si reinicias La Ruleta, cambia: escanéalo otra vez.</p>
    </div>
  );
}

function EnTele() {
  return (
    <div>
      <button onClick={() => window.open('/pantalla', 'pantalla-ruleta', 'popup,width=1280,height=720')}>Abrir la Pantalla</button>
      <ol style={{ paddingLeft: 22 }}>
        <li>Conecta la tele por HDMI o AirPlay.</li>
        <li>En Ajustes del Sistema → Pantallas, elige <b>«Usar como pantalla ampliada»</b>. Si se duplica, la tele enseñaría esta pantalla y la canción se vería.</li>
        <li>Arrastra la ventana «Pantalla» a la tele y ponla a pantalla completa (botón verde, o Control + Cmd + F).</li>
        <li>Pulsa «Activar sonido» una vez en esa ventana.</li>
      </ol>
    </div>
  );
}

function NuevaPartida({ datos, avisar, alEmpezar }: { datos: MensajeControl; avisar: (t: string) => void; alEmpezar: () => void }) {
  const actual = datos.equipos.map((e) => e.nombre);
  const [equipos, setEquipos] = useState<string[]>(actual.length >= 2 ? actual : ['Equipo 1', 'Equipo 2', 'Equipo 3', 'Equipo 4']);
  const [rondas, setRondas] = useState(datos.totalRondas);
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
      config: { rondas, priorizarPreferidas: priorizar, pruebas },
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
              <span>{INFO_PRUEBA[p].nombre}</span>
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
