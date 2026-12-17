# Presupuesto Laboratorio NBU (PWA)

Aplicación web progresiva para armar presupuestos a partir del nomenclador incluido en `practices.json`.

## Publicar en GitHub Pages

1. Creá un repositorio en GitHub.
2. Subí **el contenido de esta carpeta directamente a la raíz** del repositorio (no la carpeta contenedora `nbu-pwa`).
3. En GitHub, abrí **Settings → Pages**.
4. En **Build and deployment**, elegí **Deploy from a branch**, seleccioná `main` y `/ (root)` y guardá.
5. Esperá la publicación y abrí la URL que informa GitHub Pages.
6. En Android/Chrome, abrí esa URL y elegí **Instalar aplicación** o **Agregar a pantalla principal**.

La PWA requiere HTTPS; GitHub Pages lo proporciona automáticamente.

## Uso sin conexión y almacenamiento

- La aplicación precarga el HTML, CSS, JavaScript, nomenclador, manifest e iconos.
- Cuando hay conexión, intenta obtener la versión publicada; si no hay conexión, utiliza la copia guardada.
- Valores UB, logo, modificaciones del nomenclador y contraseña administrativa se guardan en el almacenamiento local del navegador.
- Esos datos **no se sincronizan** entre celulares o navegadores y pueden perderse si se borran los datos del sitio. Exportá periódicamente la base modificada desde Administración.
- El logo debe ser una imagen de hasta 700 KB.

## Administración y seguridad

La contraseña de administración predeterminada es `laboratorio`. Es una barrera de interfaz, **no un control de acceso seguro**: el código y los datos de una PWA pública pueden inspeccionarse desde el navegador. No guardes datos personales o clínicos sensibles en una publicación pública ni consideres esta contraseña una protección de confidencialidad.

## Archivos

- `index.html`: estructura de la aplicación.
- `styles.css`: estilos y adaptación a móviles / impresión.
- `app.js`: cálculos, búsqueda, presupuesto y administración.
- `practices.json`: nomenclador local.
- `manifest.json`: metadatos de instalación.
- `sw.js`: caché para funcionamiento sin conexión.
- `icon-192.png` y `icon-512.png`: iconos de instalación.
