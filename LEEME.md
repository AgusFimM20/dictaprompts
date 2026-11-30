# DictaPrompts

Web app para iPhone (se instala desde Safari). Funciona sin internet y guarda todo en el teléfono.

## Publicarla (una sola vez)

### Opción A: Cloudflare Pages (la más simple)
1. Desde una computadora: dash.cloudflare.com > Workers & Pages > Create > Pages > Upload assets.
2. Nombre del proyecto: `dictaprompts`. Arrastrá TODOS los archivos de esta carpeta (no la carpeta zip).
3. Te da una dirección tipo `https://dictaprompts.pages.dev`.

### Opción B: GitHub Pages
1. Repo nuevo (por ejemplo `dictaprompts`), subí todos los archivos a la raíz.
2. Settings > Pages > Branch: main / root > Save.
3. Queda en `https://TU_USUARIO.github.io/dictaprompts/`.

## Instalar en el iPhone
1. Abrí la dirección en Safari.
2. Botón Compartir > "Agregar a pantalla de inicio".
3. Abrila una vez con internet para que quede guardada para uso sin conexión.

## Actualizar sin reinstalar
1. Cambiá los archivos y en `sw.js` subí el número de `VERSION` (por ejemplo 1.0.0 a 1.0.1).
2. Volvé a subir los archivos (Cloudflare: Create deployment en el mismo proyecto; GitHub: commit).
3. En el iPhone tocá el botón de flecha circular arriba. Tus datos no se tocan.

## Cómo dictar
- "Nuevo prompt" / "otro prompt" / "siguiente prompt": separa prompts.
- "Carpeta X" / "proyecto X" / "destino X": manda ese prompt a la carpeta X.
- Si no decís carpeta, usa la del prompt anterior, la carpeta en la que estás o las palabras clave.
- Si nombrás una carpeta que no existe, en la confirmación te ofrece crearla.
Todo esto se cambia en Ajustes.

## Importante sobre los datos
Quedan guardados dentro de la app instalada. Si borrás el ícono de la pantalla, se borran.
Usá Ajustes > Exportar copia cada tanto.
