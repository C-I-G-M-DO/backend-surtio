import cloudinary from "../config/cloudinary.js";

const CACHE_TTL_MS = 5 * 60 * 1000;
let catalogo;
let venceCache = 0;
let consultaEnCurso;

async function cargarCatalogo() {
  const imagenes = new Map();
  let cursor;

  do {
    const consulta = cloudinary.search
      .expression("folder:productos AND resource_type:image")
      .sort_by("public_id", "asc")
      .max_results(500);
    if (cursor) consulta.next_cursor(cursor);

    const pagina = await consulta.execute();
    for (const { public_id, secure_url } of pagina.resources) {
      imagenes.set(public_id, { public_id, url: secure_url });
    }
    cursor = pagina.next_cursor;
  } while (cursor);

  catalogo = [...imagenes.values()];
  venceCache = Date.now() + CACHE_TTL_MS;
  return catalogo;
}

export const obtenerImagenes = async (req, res) => {
  try {
    if (Date.now() < venceCache) return res.json(catalogo);

    consultaEnCurso ??= cargarCatalogo().finally(() => {
      consultaEnCurso = undefined;
    });
    return res.json(await consultaEnCurso);
  } catch (error) {
    console.error("Error consultando el catálogo de Cloudinary:", error);
    if (catalogo) return res.json(catalogo);
    return res.status(500).json({ message: "No se pudo cargar el catálogo de imágenes." });
  }
};
