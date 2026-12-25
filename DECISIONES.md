# Decisiones

Cosas que se eligieron por sencillez y son fáciles de cambiar.

## Reglas (`juego/`)
- Todo son funciones puras: `aplicar(partida, accion, azar)` devuelve un resultado nuevo y no modifica nada.
- Los puntos no se guardan: se calculan sumando el `historial`. Así siempre coinciden y deshacer no puede dejarlos desfasados.
- El motor no lleva cronómetro. Recibe `tiempoAgotado` y lo trata como fallo; el reloj es del servidor.
- Un ajuste manual nunca deja a un equipo por debajo de cero.
- Desempate: una ronda extra solo con los equipos empatados.

## Datos (`servidor/`)
- SQLite con `node:sqlite` (incluido en Node): evita una dependencia nativa. Es experimental en Node 22 y 24 y saca un aviso al arrancar.
- La partida se guarda como registro de acciones con su semilla y se reproduce al reabrir. Más pequeño y fiable que volcar el estado entero.
- Cada acción lleva un id de cliente único: reintentarla no la aplica dos veces.
- Copias con `backup()` de SQLite (nunca copiando el archivo en uso); se conservan las 10 últimas.
- Restaurar exige la base cerrada y guarda antes una copia `antes-de-restaurar`.
- La partida en espera que se crea al arrancar (cuando no hay otra que continuar) no puede fallar: si fallara, el servidor no arrancaría y no habría Control para arreglar la lista. Si quedan menos de 3 canciones activas usa la lista entera, y «Año de la canción» solo entra si alguna canción es de 1950 a 2029. «Partida nueva» sí lo exige todo y explica qué falta.

## Red (`servidor/`)
- Dos servidores Fastify: **Control y Pantalla** en `127.0.0.1` (solo el Mac) y **jugadores** en la red local. Las rutas de Control no existen en el puerto de los móviles, así que un invitado no puede abrirlas ni conociendo la dirección.
- Pantalla va en el puerto de Control porque la tele es una ventana del propio Mac.
- Se rechazan `Host` y `Origin` que no sean los propios (evita DNS rebinding y webs de terceros).
- Los móviles solo envían intenciones (girar y responder). El servidor mira equipo, turno, fase y reloj; un móvil nunca valida ni manda puntos.
- Las vistas se construyen con lista blanca de campos; la canción actual solo viaja en SOLUCION y FINAL.
- Límites por IP: 10 códigos fallidos por IP (se recuperan a 1 cada 6 s), mensajes y entradas con cubo de fichas. Por IP, para no bloquear a 40 móviles distintos.
- Mensajes de WebSocket de 4 KB como máximo y cuerpos HTTP de 8 KB.
- Si el puerto está ocupado se prueba el siguiente (hasta 20).
- Tras recuperar una prueba en curso, el reloj queda en pausa con su tiempo completo y el DJ lo reanuda.
- Si el DJ cambia la canción con la prueba en marcha, el reloj vuelve a empezar con el tiempo entero: la nueva suena desde el principio, aunque el tiempo de la anterior se hubiera agotado.
- Cada acción lleva un id: un reintento se confirma sin revalidar la fase.

## Jugadores
- La lista la hace el DJ y el móvil elige quién es de entre los nombres libres. `/api/unirse` recibe el identificador público de la persona, nunca un nombre.
- Sin tabla nueva: una persona de la lista es una fila de `jugadores` con `con_movil = 0`. Al elegirla, su `id` pasa a ser el identificador privado del móvil; al liberarla, vuelve a uno aleatorio.
- «Sin equipo» es `equipo_id = ''`. Quien no tiene equipo ve la partida, pero el servidor rechaza sus acciones.
- No se admiten dos nombres iguales (sin contar tildes ni mayúsculas), porque en la lista no se distinguirían.
- Al empezar otra partida se copian nombres, fotos y equipo si sigue existiendo. Los móviles vuelven a elegir porque cambia el código.

## Aspecto
- Navidad cristiana: belén en la entrada y en el final, guirnalda en el resto y corona de abeto en la ruleta.
- Verde y granate de base, crema para leer y dorado solo para estrellas, puntos y equipo en turno.
- Dibujos propios en SVG (`app/compartido/*.svg`), sin imágenes de terceros.
- Títulos en Berkshire Swash. Las cifras van en Figtree: el 0 de Berkshire parece una «o».

## Dependencias
- Ejecución: `fastify`, `@fastify/websocket` (incluye `ws`).
- Solo desarrollo: `typescript`, `vitest`, `@types/node`, `ws` y `@types/ws` (las pruebas necesitan un cliente WebSocket que permita fijar `Origin`).
- Sin dependencia de SQLite: se usa `node:sqlite`.

## Pendiente de decidir
- Node del equipo de desarrollo es v25 (no LTS). El prompt pide LTS 22/24.

## Cronología con tres canciones (22-12-2026)

**Pedido del DJ.** La prueba de Cronología da tres canciones y el equipo las ordena de la más antigua a la más nueva. Solo vale si acierta el orden de las tres.

- Se eliminan las líneas del tiempo por equipo y el reparto inicial de tres canciones. Ya no hay «huecos»: la respuesta es `{ tipo: 'orden', ids }`.
- El trío se elige con años distintos siempre que sea posible. Si dos son del mismo año, vale cualquier orden entre ellas.
- A todos se les enseñan título y artista del trío durante la prueba (hace falta para ordenarlas), pero nunca el año hasta la solución.
- La partida solo necesita 3 canciones. Si no quedan tres libres se vuelven a barajar todas.
- Década dura 20 s por defecto (antes 15).
- **Partidas guardadas antes de este cambio:** se reproducen con semilla y las reglas distintas no cuadran. Al arrancar, si no se pueden reproducir, se hace una copia (`partida-no-recuperable`) y se empieza otra con los mismos equipos y la misma lista de jugadores.

## Sin robo

**Pedido del DJ.** Se elimina el robo del juego entero: un fallo (o el tiempo agotado) pasa directo a la solución y nadie más puntúa esa canción.

- Desaparecen las fases ROBO y ROBANDO, las acciones `robar`, `responderRobo` y `nadieRoba`, y los ajustes `robo`, `puntosRobo` y `segundosRobo`.
- Una partida guardada con un robo en su historial ya no se puede reproducir: el juego guarda una copia y empieza otra con los mismos equipos y jugadores, como con cualquier partida de reglas antiguas.

## Pantalla en un iPad

**Pedido del DJ.** La Pantalla puede verse en un iPad por la wifi, además de en la tele, con una colocación propia.

- Formato «Tele» (16:9, marcador a la derecha), «iPad» (4:3, marcador en una franja abajo y letra calculada también por el alto) o «Automático» (por la proporción de la pantalla; por debajo de 1,65 es iPad). Lo elige el DJ en Ajustes → Pantalla y cambia al momento. Vive en memoria: al reiniciar vuelve a Automático.
- El iPad entra por el puerto de los jugadores, porque el de Control solo escucha en 127.0.0.1. Como la vista lleva el código de la sala y la lista de invitados, todo pide una llave aleatoria de 128 bits por arranque. Solo la enseña Control, en un QR. La página la guarda y la quita de la barra de direcciones.
- La Pantalla del iPad se compila aparte (`dist/pantalla`, bajo `/pantalla/`) para que en el puerto de los jugadores no haya ningún archivo de Control.
- Probado en 1194×834 (iPad Pro 11"), 1366×1024 (12,9") y 1920×1080. De paso se arreglaron dos cosas que se salían en la tele: Ordena por fecha (el reloj va ahora al lado de las canciones) y la pantalla final (ganador y marcador en dos columnas).
