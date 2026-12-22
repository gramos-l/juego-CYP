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

## Red (`servidor/`)
- Dos servidores Fastify: **Control y Pantalla** en `127.0.0.1` (solo el Mac) y **jugadores** en la red local. Las rutas de Control no existen en el puerto de los móviles, así que un invitado no puede abrirlas ni conociendo la dirección.
- Pantalla va en el puerto de Control porque la tele es una ventana del propio Mac.
- Se rechazan `Host` y `Origin` que no sean los propios (evita DNS rebinding y webs de terceros).
- Los móviles solo envían intenciones (girar, responder, robar). El servidor mira equipo, turno, fase y reloj; un móvil nunca valida ni manda puntos.
- Las vistas se construyen con lista blanca de campos; la canción actual solo viaja en SOLUCION y FINAL.
- Límites por IP: 10 códigos fallidos por IP (se recuperan a 1 cada 6 s), mensajes y entradas con cubo de fichas. Por IP, para no bloquear a 40 móviles distintos.
- Mensajes de WebSocket de 4 KB como máximo y cuerpos HTTP de 8 KB.
- Si el puerto está ocupado se prueba el siguiente (hasta 20).
- Tras recuperar una prueba en curso, el reloj queda en pausa con su tiempo completo y el DJ lo reanuda.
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
