# Direcciones visuales · DM Screen Plus

Abre [index.html](index.html) directamente en un navegador de escritorio. Los botones **A** y **B** cambian la dirección visual sin cambiar de pantalla ni perder la campaña o el modo.

## Decisiones de diseño

| Token o componente | A · Mesa de campaña | B · Cuaderno editorial |
| --- | --- | --- |
| Fondo, navegación y superficie | Tinta cálida, nogal oscuro y carbón tostado | Papel cálido, navegación salvia y marfil |
| Texto principal y secundario | Marfil y arena | Verde tinta y verde grisáceo |
| Acento y foco | Latón para acciones y ámbar claro para el foco | Verde bosque para acciones y foco verde intenso |
| Tipografía | Georgia y Segoe UI con alternativas del sistema | Palatino y la sans serif del sistema, con portada en cursiva |
| Portada y paneles | Cantos de 10 px, sombreado suave y filete discreto | Cantos de 2 px y filetes superiores de mayor peso |
| Mapa | Curvas de nivel de tinta sobre fondo oscuro | Curvas de nivel verdes sobre fondo claro cuadriculado |

Los tokens quedan en `style.css`, dentro del prototipo. Las variables cubren fondos, texto, estados, bordes, mapa, tipografía, radio y separación. La cabecera reúne campaña, búsqueda y comparación A/B. El selector de modo conserva la vista y adapta los nombres de navegación. En Dirigir, los controles de navegación y acciones miden al menos 48 px de alto. Las referencias muestran nombre, tipo y origen. Las fichas de personaje reservan un espacio para el retrato y la portada reserva un área independiente para el mapa.

## Recorrido

1. Cambia A/B en la portada y en una ficha para comparar el mismo contenido.
2. En **Preparar**, abre la siguiente sesión. En **Dirigir**, entra desde **Mesa de juego** o **Consulta rápida**.
3. Pulsa **/** para buscar. Escribe «personaje cuaderno», usa **Tab** para saltar al resultado y **Enter** para abrirlo. **Esc** cierra la búsqueda y devuelve el foco al botón.
4. Cambia a **El Brezal de Vidrio**. La selección lleva a su portada y la búsqueda usa sus propias referencias.

Referencias de tamaño en píxeles CSS: PC ancho, tablet horizontal a 1200 × 750 y tablet vertical a 750 × 1200. En vertical la navegación pasa encima del contenido. Los datos y las curvas del mapa son sintéticos. Los marcos muestran el espacio destinado a imágenes del usuario. La carga de archivos, la edición de fichas, la persistencia y el vínculo con campañas reales quedan fuera de este prototipo.
