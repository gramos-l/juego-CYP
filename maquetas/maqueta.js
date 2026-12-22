/*
 * Maqueta: sustituye al servidor por datos inventados para poder ver las pantallas reales.
 * No hay partida de verdad: WebSocket y fetch son simulados. Abajo hay una barra para cambiar de escena.
 */
(function () {
  var CLIENTE = document.currentScript.getAttribute('data-cliente'); // pantalla | control | jugador

  // ---------- Datos inventados ----------
  var EQUIPOS = [
    { id: 'e1', nombre: 'Los Novios', puntos: 5 },
    { id: 'e2', nombre: 'Familia Ramos', puntos: 3 },
    { id: 'e3', nombre: 'Amigos del Cole', puntos: 4 },
    { id: 'e4', nombre: 'Primos Rebeldes', puntos: 1 },
  ];
  var CANCIONES = {
    c1: { id: 'c1', titulo: 'Dancing Queen', artista: 'ABBA', anio: 1976 },
    c2: { id: 'c2', titulo: 'Mi gran noche', artista: 'Raphael', anio: 1967 },
    c3: { id: 'c3', titulo: 'Despacito', artista: 'Luis Fonsi', anio: 2017 },
    c4: { id: 'c4', titulo: 'Bailando', artista: 'Enrique Iglesias', anio: 2014 },
    c5: { id: 'c5', titulo: 'Livin la vida loca', artista: 'Ricky Martin', anio: 1999 },
  };
  var TRIO = [CANCIONES.c3, CANCIONES.c2, CANCIONES.c5]; // se enseñan desordenadas; la solución las ordena por año
  var NOMBRES = [['Marta', 'e1'], ['Pepe', 'e1'], ['Carmen', 'e1'], ['Lucía', 'e2'], ['Tío Paco', 'e2'], ['Nerea', 'e3'], ['Dani', 'e3'], ['Álvaro', 'e4'], ['Sofía', 'e4']];
  var JUGADORES = NOMBRES.map(function (n, i) {
    return { id: 'movil-' + i, nombre: n[0], equipoId: n[1], conMovil: i !== 4, publico: 'abcdef012345678' + i, foto: 0, fotoUrl: null };
  });

  // ---------- Escenas (una por momento de la partida) ----------
  var ESCENAS = {
    inicio: { nombre: 'Entrada', fase: 'INICIO' },
    turno: { nombre: 'Turno', fase: 'TURNO' },
    girando: { nombre: 'Girando', fase: 'GIRANDO', prueba: 'cronologia' },
    cronologia: { nombre: 'Cronología', fase: 'PRUEBA', prueba: 'cronologia', reloj: 22000 },
    artista: { nombre: 'Artista', fase: 'PRUEBA', prueba: 'artista', cancion: 'c1', reloj: 8000 },
    robo: { nombre: 'Robo', fase: 'ROBO', prueba: 'titulo', cancion: 'c1', resultado: 'fallo' },
    solucion: { nombre: 'Solución (acierta)', fase: 'SOLUCION', prueba: 'artista', cancion: 'c1', resultado: 'acierto' },
    solucionCrono: { nombre: 'Solución cronología', fase: 'SOLUCION', prueba: 'cronologia', resultado: 'acierto' },
    fallo: { nombre: 'Solución (falla)', fase: 'SOLUCION', prueba: 'titulo', cancion: 'c2', resultado: 'nadie-roba' },
    pausa: { nombre: 'Pausa', fase: 'PRUEBA', prueba: 'decada', cancion: 'c4', reloj: 9000, pausado: true },
    final: { nombre: 'Final', fase: 'FINAL', cancion: 'c5', ganadores: ['e1'] },
  };
  var PRUEBAS = ['cronologia', 'artista', 'titulo', 'decada', 'continua'];
  var AJUSTE = { cronologia: [2, 30], artista: [1, 20], titulo: [1, 20], decada: [1, 15], continua: [2, 25] };
  if (CLIENTE === 'jugador') ESCENAS.formulario = { nombre: 'Formulario de entrada', fase: 'INICIO' };
  var escena = (location.hash || '#turno').slice(1);
  if (!ESCENAS[escena]) escena = 'turno';

  function reloj(e) {
    if (!e.reloj) return { estado: 'parado', restanteMs: 0 };
    return { estado: e.pausado ? 'pausado' : 'corriendo', restanteMs: e.reloj };
  }

  function publico(e) {
    var activa = e.fase !== 'INICIO' && e.fase !== 'FINAL';
    var aj = e.prueba ? AJUSTE[e.prueba] : null;
    return {
      fase: e.fase, pausado: !!e.pausado, ronda: activa ? 3 : 0, totalRondas: 8,
      equipoEnTurnoId: activa ? 'e1' : null, prueba: e.prueba || null, pruebasActivas: PRUEBAS,
      ajustePrueba: aj ? { puntos: aj[0], segundos: aj[1] } : null,
      ladronId: e.fase === 'ROBANDO' ? 'e3' : null, resultado: e.resultado || null,
      equipos: EQUIPOS.map(function (q) {
        return { id: q.id, nombre: q.nombre, puntos: q.puntos };
      }),
      solucion: (e.fase === 'SOLUCION' || e.fase === 'FINAL') && e.prueba !== 'cronologia' ? CANCIONES[e.cancion] : null,
      trio: e.prueba === 'cronologia' && ['PRUEBA', 'ROBO', 'ROBANDO', 'SOLUCION'].indexOf(e.fase) >= 0 ? TRIO.map(function (c) { return { id: c.id, titulo: c.titulo, artista: c.artista }; }) : null,
      solucionOrden: e.prueba === 'cronologia' && e.fase === 'SOLUCION' ? TRIO.slice().sort(function (a, b) { return a.anio - b.anio; }) : null,
      empate: 'ninguno', ganadores: e.ganadores || [],
      config: { robo: true, puntosRobo: 1, segundosRobo: 15 },
    };
  }

  function mensaje(clave) {
    var e = ESCENAS[clave];
    var base = publico(e);
    base.reloj = reloj(e);
    if (CLIENTE === 'pantalla') {
      base.codigo = 'G7C4'; base.entradaAbierta = true;
      base.jugadores = JUGADORES.map(function (j) { return { nombre: j.nombre, equipoId: j.equipoId, conMovil: j.conMovil, fotoUrl: null }; });
    } else if (CLIENTE === 'jugador') {
      base.jugadores = JUGADORES.map(function (j) { return { nombre: j.nombre, equipoId: j.equipoId, conMovil: j.conMovil, fotoUrl: null }; });
      base.miEquipoId = 'e1'; base.esMiTurno = true; base.puedeRobar = e.fase === 'ROBO' && false;
      base.puedeProponerBoda = e.fase === 'FINAL'; base.miCancionBoda = null; base.miFotoUrl = null; base.miNombre = 'Marta';
    } else {
      base.codigo = 'G7C4'; base.entradaAbierta = true; base.jugadores = JUGADORES;
      base.trioOculto = e.prueba === 'cronologia' && e.fase !== 'TURNO' && e.fase !== 'INICIO' ? TRIO : null;
      base.cancionOculta = e.prueba !== 'cronologia' && e.cancion && e.fase !== 'TURNO' && e.fase !== 'INICIO' ? CANCIONES[e.cancion] : null;
      base.puedeDeshacer = e.fase !== 'INICIO'; base.rebarajadas = 0;
    }
    return base;
  }

  // ---------- WebSocket simulado ----------
  var sockets = [];
  function Falso(url) {
    var s = this; this.url = url; this.readyState = 0; this.OPEN = 1; this.CLOSED = 3;
    sockets.push(this);
    setTimeout(function () { s.readyState = 1; if (s.onopen) s.onopen({}); s.enviarEstado(); }, 30);
  }
  Falso.prototype.enviarEstado = function () {
    if (this.readyState === 1 && this.onmessage) this.onmessage({ data: JSON.stringify({ tipo: 'estado', datos: mensaje(escena) }) });
  };
  Falso.prototype.send = function (texto) {
    var m; try { m = JSON.parse(texto); } catch (x) { return; }
    if (m.tipo === 'boda' && this.onmessage) this.onmessage({ data: JSON.stringify({ tipo: 'boda', ok: true }) });
    if (m.tipo === 'intento' && m.intento) {
      var t = m.intento.tipo;
      if (t === 'girar') irA('girando');
      if (t === 'responder') irA('solucion');
      if (this.onmessage) this.onmessage({ data: JSON.stringify({ tipo: 'resultado', id: m.id, ok: true }) });
    }
  };
  Falso.prototype.close = function () { this.readyState = 3; };
  window.WebSocket = Falso;

  function irA(clave) {
    if (!ESCENAS[clave]) return;
    var recarga = CLIENTE === 'jugador' && (clave === 'formulario' || escena === 'formulario');
    escena = clave;
    if (recarga) { location.hash = clave; location.reload(); return; }
    history.replaceState(null, '', '#' + clave);
    sockets.forEach(function (s) { s.enviarEstado(); });
    pintarBarra();
  }

  // ---------- fetch simulado ----------
  var JSON_OK = function (o) { return Promise.resolve(new Response(JSON.stringify(o), { status: 200, headers: { 'content-type': 'application/json' } })); };
  var CAT = [
    ['Dancing Queen', 'ABBA', 1976, true], ['Mi gran noche', 'Raphael', 1967, false], ['Despacito', 'Luis Fonsi', 2017, true],
    ['Bailando', 'Enrique Iglesias', 2014, false], ['Livin la vida loca', 'Ricky Martin', 1999, true], ['Bohemian Rhapsody', 'Queen', 1975, true],
  ].map(function (c, i) { return { id: i + 1, titulo: c[0], artista: c[1], anio: c[2], enlace: c[3] ? 'https://open.spotify.com/track/x' : null, audio: null, activa: true }; });
  var fetchReal = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (url, init) {
    var u = String(url);
    var accion = init && init.body ? (function () { try { return JSON.parse(init.body); } catch (x) { return {}; } })() : {};
    if (/\/api\/control\/red/.test(u)) return JSON_OK({ ok: true, ips: ['192.168.1.38'], elegida: '192.168.1.38', puertoJugadores: 4000, url: 'http://192.168.1.38:4000', cambio: false, aviso: null, conectados: 8 });
    if (/\/api\/control\/accion/.test(u)) {
      var t = accion.accion && accion.accion.tipo;
      var sig = { empezar: 'turno', girar: 'girando', empezarPrueba: 'cronologia', responder: 'solucion', robar: 'solucion', nadieRoba: 'fallo', siguiente: 'turno' }[t];
      if (sig) irA(sig);
      return JSON_OK({ ok: true, duplicada: false });
    }
    if (/\/api\/control\/(deshacer|tiempo|salir|sala|partida|copias\/crear|boda\/apuntar)/.test(u)) return JSON_OK({ ok: true });
    if (/\/api\/control\/canciones\/?(\?|$)/.test(u)) return JSON_OK({ ok: true, canciones: CAT, total: 206 });
    if (/\/api\/control\/canciones/.test(u)) return JSON_OK({ ok: true, nuevas: [], duplicadas: [], errores: [] });
    if (/\/api\/control\/boda/.test(u)) return JSON_OK({ ok: true, canciones: [{ id: 1, quien: 'Marta', titulo: 'Perfect', artista: 'Ed Sheeran', origen: 'ganador' }, { id: 2, quien: 'DJ', titulo: 'Bésame mucho', artista: 'Consuelo Velázquez', origen: 'apuntada' }] });
    if (/\/api\/control\/copias/.test(u)) return JSON_OK({ ok: true, copias: [{ nombre: 'ruleta-2026-06-12T20-01-33-inicio-partida.sqlite' }, { nombre: 'ruleta-2026-06-12T18-40-02-manual.sqlite' }] });
    if (/\/api\/control\/musica\/audio/.test(u)) return Promise.resolve(new Response('', { status: 404 }));
    if (/\/api\/control\/musica/.test(u)) return JSON_OK({ ok: true, carpeta: '~/Library/Application Support/La Ruleta/musica', archivos: 0, conAudio: 0 });
    if (/\/api\/sala/.test(u)) return JSON_OK({ ok: true, entradaAbierta: true, personas: JUGADORES.map(function (j, i) { return { id: j.publico, nombre: j.nombre, ocupada: i === 1 || i === 3 }; }) });
    if (/\/api\/(unirse|foto)/.test(u)) return JSON_OK({ ok: true, nuevo: true });
    return fetchReal ? fetchReal(url, init) : Promise.reject(new Error('sin red en la maqueta'));
  };

  // ---------- QR de mentira (las <img> no pasan por fetch) ----------
  function qrFalso() {
    var n = 25, r = '', semilla = 7;
    function ojo(x, y) { return '<rect x="' + x + '" y="' + y + '" width="7" height="7" fill="#000"/><rect x="' + (x + 1) + '" y="' + (y + 1) + '" width="5" height="5" fill="#fff"/><rect x="' + (x + 2) + '" y="' + (y + 2) + '" width="3" height="3" fill="#000"/>'; }
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) {
      var esquina = (x < 8 && y < 8) || (x > n - 9 && y < 8) || (x < 8 && y > n - 9);
      semilla = (semilla * 9301 + 49297) % 233280;
      if (!esquina && semilla / 233280 > 0.52) r += '<rect x="' + x + '" y="' + y + '" width="1" height="1"/>';
    }
    return 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 ' + (n + 2) + ' ' + (n + 2) + '" shape-rendering="crispEdges"><rect x="-1" y="-1" width="' + (n + 2) + '" height="' + (n + 2) + '" fill="#fff"/>' + r + ojo(0, 0) + ojo(n - 7, 0) + ojo(0, n - 7) + '</svg>');
  }
  var QR = qrFalso();
  new MutationObserver(function () {
    document.querySelectorAll('img[src*="qr.svg"]').forEach(function (i) { i.setAttribute('src', QR); });
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });

  // ---------- Móvil: entrada guardada en memoria ----------
  if (CLIENTE === 'jugador') {
    var almacen = {}, unido = escena !== 'formulario';
    almacen['ruleta.movil'] = JSON.stringify({ id: 'movil-maqueta-0001', codigo: 'G7C4', nombre: 'Marta', unido: unido });
    try { Object.defineProperty(window, 'localStorage', { value: { getItem: function (k) { return k in almacen ? almacen[k] : null; }, setItem: function (k, v) { almacen[k] = String(v); }, removeItem: function (k) { delete almacen[k]; } } }); } catch (x) { /* se usa el del navegador */ }
    window.__maquetaEntrada = function () { almacen['ruleta.movil'] = JSON.stringify({ id: 'movil-maqueta-0001', codigo: '', nombre: '', unido: false }); };
  }

  // ---------- Barra de escenas ----------
  var barra;
  function pintarBarra() {
    if (!barra) return;
    barra.innerHTML = '<b>Maqueta con datos inventados</b> · escena: ';
    var claves = Object.keys(ESCENAS);
    claves.forEach(function (c) {
      var b = document.createElement('button');
      b.textContent = ESCENAS[c].nombre;
      b.setAttribute('aria-pressed', String(c === escena));
      b.onclick = function () { irA(c); };
      barra.appendChild(b);
    });
  }
  window.addEventListener('DOMContentLoaded', function () {
    var estilo = document.createElement('style');
    estilo.textContent = '#maqueta{position:fixed;left:0;right:0;bottom:0;z-index:99999;background:#17130fee;color:#fff8e4;font:600 12px/1.2 system-ui,sans-serif;padding:6px 8px;display:flex;flex-wrap:wrap;gap:4px;align-items:center}#maqueta b{margin-right:4px}#maqueta button{min-height:28px;min-width:0;padding:2px 9px;border-radius:99px;border:0;background:#fff8e4;color:#17130f;font:700 12px system-ui,sans-serif;box-shadow:none;cursor:pointer}#maqueta button[aria-pressed=true]{background:#ffcb2e;outline:2px solid #fff}body{padding-bottom:' + (CLIENTE === 'jugador' ? 70 : 44) + 'px}';
    document.head.appendChild(estilo);
    barra = document.createElement('div'); barra.id = 'maqueta'; barra.setAttribute('role', 'toolbar'); barra.setAttribute('aria-label', 'Escenas de la maqueta');
    document.body.appendChild(barra); pintarBarra();
  });
})();
