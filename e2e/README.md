# Regresión de los recorridos de Mesa

Ejecuta estos comandos desde la raíz con Node.js 22 o posterior.

```sh
npm ci
npm ci --prefix e2e
cd e2e
npx playwright install chromium
npm test
```

Para usar Edge instalado en Windows, ejecuta `$env:DMSP_E2E_BROWSER = 'msedge'` en PowerShell antes de `npm test`. La prueba usa un contexto nuevo por caso. El viewport de 1200 × 750 CSS px, factor 1,6 y entrada táctil aproxima una tablet de 1920 × 1200 en horizontal.

El harness levanta Fastify y sirve la compilación real de Vite en dos puertos efímeros de loopback. Configura el proxy hacia su propio Fastify. Crea la base de campaña en memoria e importa las fixtures SRD 5.1 del repositorio a una carpeta temporal que limpia al cerrar. Las altas de datos sintéticos usan HTTP y los recorridos usan las pantallas y enlaces de la aplicación. La configuración de prueba se proporciona explícitamente y Vite tiene desactivada la carga de archivos de entorno.

## Recorridos verificados

- Cambio de campaña desde Gestión, ámbito del listado de Mundo y rechazo HTTP de lectura y escritura cruzadas. Se comprueba que el registro original conserva sus valores.
- Mapa de Mesa con imagen cargada, pines compartidos y exclusivos por versión y ocultación de un pin privado. El pin vinculado abre una ficha de tienda con Markdown, inventario, precio, cantidad y enlace al objeto.
- Referencia de Mesa desde el inventario, búsqueda filtrada por criaturas y apertura de una ficha con acciones.
- Generación de un encuentro, envío de dos enemigos al combate, inicio de ronda y persistencia de los PV y del turno después de recargar.
- Alta rápida en Combate de Mesa: búsqueda de criaturas del libro con cantidad (Goblin 1…4 numerados), monstruo de la campaña con sus PG y CA, «Añadir grupo» con la ficha de combate del PJ y «Tirar por el resto».
- Combate de Mesa avanzado: iniciativa de grupo, usos limitados leídos del bloque de estadísticas (recarga con d6, X/día, espacios de conjuro), bando aliado fuera de la dificultad, retoque rápido de nombre/CA/PG/nota, estado «Ensangrentado» y refuerzo en espera que entra con iniciativa tirada.
- Vuelta al combate: turno, selección, desplazamiento y «Deshacer» se conservan al ir a Referencia, al volver con Atrás o la pestaña Combate y al recargar; «Deshacer» se niega si otro dispositivo cambió el encuentro.
- Reglas de 2014 en Combate: iniciativa 0 real, sorpresa hasta el final del primer turno, una salvación de concentración por fuente de daño y fin de la concentración al quedar incapacitado.
- Creación y edición de una sesión, apertura en Mesa, preparación de la aplicación y las notas, y recarga sin conexión con las notas visibles.
- Arranque por `/table/` en modo avión con dos campañas guardadas, daño, nota rápida, recarga inmediata, fichas del mundo y reconexión; servidor caído sin nada guardado; respuesta de guardado perdida; actualización de la base local anterior con una nota sin enviar; encuentro borrado en otro dispositivo.
- Panel de Grupo en Gestión y Mesa (PJ activos, pasivas, salvaciones, orden por Percepción pasiva). En las notas de Mesa: PNJ improvisado con deshacer, botín con procedencia y receptor, ambos también sin conexión y sincronizados al volver; búsqueda en el diario de campaña con resaltado y registro de botín con filtros.
- Viaje en Mesa con clima diario y tiradas por guardia (aceptar un encuentro como combate preparado, ignorar otro), aviso único de fechas alcanzadas en notificación y diario, tirada de una tabla incrustada en las notas añadida al diario y edad del PNJ en Gestión.
- Reparto de la sesión («Probablemente aparezcan») marcado en Gestión con «Añadir todos los mencionados» y el selector; en Mesa, toda la sesión en una pantalla, la tarjeta abre la ficha y el combate preparado vinculado se inicia con un toque (iniciativa de monstruos tirada), también sin conexión y sincronizado al volver.
- `@fire` en las notas inserta la mención del conjuro Fire Bolt, que en Mesa se abre en una hoja lateral sin salir de la página; conjuros de PNJ elegidos del libro y bloque de estadísticas vinculado en la ficha de Gestión y en la de Mesa.
- Inicio de campaña con fecha del mundo, número de fichas, «Editado recientemente» y alta rápida de PNJ; «Mover a…» táctil hasta el nivel superior del árbol; salida de Mesa desde el menú de la cabecera con confirmación.
- Árbol de la campaña: estado abierto recordado por campaña, «Expandir/Contraer todo», búsqueda que mantiene visibles los antepasados y resalta la coincidencia, arrastre inválido de un lugar a su propio descendiente, arrastre de un PNJ a otro lugar (cambia su residencia y su ubicación actual) con «Deshacer», e Intro → ficha lateral → «Mover a…» como alternativa sin arrastre.

La emulación comprueba interacción táctil y viewport. El dispositivo físico, los presupuestos de rendimiento y la instalación como PWA quedan fuera de esta ejecución.

## Texto alternativo desactualizado al cambiar de versión del mapa

El caso `map image alternative text follows the selected version when both versions reuse an asset` crea las versiones Morning y Evening con la misma imagen. Al elegir Evening en Mesa, tanto los marcadores como el texto alternativo deben corresponder a esa versión. Ejecuta la regresión con `npx playwright test -g "map image alternative text"` desde `e2e/`.
