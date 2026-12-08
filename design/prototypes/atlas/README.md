# Valdumbría · Atlas de campaña

Abre [index.html](index.html) en un navegador de escritorio o móvil. El prototipo funciona desde el archivo local y utiliza ilustraciones SVG originales y datos ficticios.

## Recorridos

1. En **Mapa**, elige **42 D. V. · Antes de la crecida**, amplía el mapa y desplázalo. Abre **El Farol de Cobre** desde el marcador, consulta precio y existencias, y abre **Linterna de marea**. Vuelve a la tienda y después al mapa con los botones de regreso o con Escape. El foco vuelve primero al objeto y después al marcador. Se conservan el encuadre y la época.
2. En **Sesiones**, abre a **Iria Salobre** desde la nota y vuelve al vínculo. Usa **Editar nota** para modificar el título y el cuerpo. **Guardar cambios** actualiza la lectura y **Cancelar** descarta los cambios. En **Directorio**, busca por nombre, tipo o lugar. Prueba «PNJ» para abrir la misma ficha desde el listado.

## Decisiones de diseño

- El mapa y la nota quedan a la vista junto al panel de referencia en horizontal. En vertical o en ventanas estrechas, la ficha ocupa toda la pantalla y el foco queda dentro hasta volver.
- El botón de regreso nombra el punto de origen. El título recibe el foco al abrir la ficha y, al regresar, lo recupera el control que la abrió.
- El mapa responde al arrastre, a la rueda, a los controles de zoom y a las flechas del teclado. El listado de lugares ofrece acceso a los mismos registros aunque un marcador quede fuera del encuadre.
- Las variables de color y familias tipográficas están al principio de [atlas.css](atlas.css). La combinación provisional usa carbón cálido, latón, Georgia y la sans del sistema.
- El directorio muestra un mensaje si la búsqueda no encuentra registros. La tienda muestra cero unidades para el cordel agotado en la época actual, y el paso permite ver una ficha sin vínculos.

## Alcance

Cinco registros, un mapa ilustrado con dos variantes y una nota editable. El cambio de época modifica la posición del paso, el tratamiento visual del mapa y las existencias. La nota se guarda en el navegador cuando el perfil admite almacenamiento local. El encuadre, la época y la navegación viven en la pestaña durante la visita. El zoom táctil se realiza con botones.
