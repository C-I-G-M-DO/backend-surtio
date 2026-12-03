import Sale from "../models/sale.js";

const PAGE_SIZE = 25;
const DATE_FORMAT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const ACCENTED_LETTERS = {
  a: "[aáàâãäå]",
  c: "[cç]",
  e: "[eéèêë]",
  i: "[iíìîï]",
  n: "[nñ]",
  o: "[oóòôõö]",
  u: "[uúùûü]",
  y: "[yýÿ]",
};
const saleTotal = {
  $cond: [
    { $isNumber: "$total" },
    "$total",
    { $convert: { input: "$subtotal", to: "double", onError: 0, onNull: 0 } },
  ],
};

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function productPattern(value) {
  const normalized = value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return Array.from(normalized, (letter) => {
    const accented = ACCENTED_LETTERS[letter];
    return accented ? `${accented}[\u0300-\u036f]*` : escapeRegex(letter);
  }).join("");
}

function readDate(value) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !DATE_FORMAT.test(value)) return null;

  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString() === value ? date : null;
}

function readAmount(value) {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || !value.trim()) return null;

  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

export async function obtenerHistorialPaginado(req, res) {
  try {
    const { page = "1", orden = "", producto = "" } = req.query;
    const pageNumber = typeof page === "string" && /^\d+$/.test(page) ? Number(page) : 0;
    const from = readDate(req.query.desde);
    const until = readDate(req.query.hasta);
    const minimum = readAmount(req.query.montoMin);
    const maximum = readAmount(req.query.montoMax);

    if (!Number.isSafeInteger(pageNumber * PAGE_SIZE) || pageNumber < 1) {
      return res.status(400).json({ message: "La página solicitada no es válida." });
    }
    if (from === null || until === null || (from && until && from >= until)) {
      return res.status(400).json({ message: "El período solicitado no es válido." });
    }
    if (minimum === null || maximum === null || (minimum !== undefined && maximum !== undefined && minimum > maximum)) {
      return res.status(400).json({ message: "El rango de montos no es válido." });
    }
    if (typeof orden !== "string" || typeof producto !== "string" || orden.length > 120 || producto.length > 120) {
      return res.status(400).json({ message: "Los filtros de orden y producto admiten hasta 120 caracteres." });
    }

    // Aggregations do not cast identifiers, unlike Mongoose find queries.
    const owner = { userId: Sale.schema.path("userId").cast(req.userId) };
    const filter = { ...owner };
    const expressions = [];

    if (from || until) {
      filter.createdAt = { ...(from && { $gte: from }), ...(until && { $lt: until }) };
    }
    if (producto.trim()) {
      filter["items.nombre"] = { $regex: productPattern(producto.trim()), $options: "i" };
    }
    if (orden.trim()) {
      expressions.push({
        $regexMatch: {
          input: { $convert: { input: "$numeroOrden", to: "string", onError: "", onNull: "" } },
          regex: escapeRegex(orden.trim()),
        },
      });
    }
    if (minimum !== undefined) expressions.push({ $gte: [saleTotal, minimum] });
    if (maximum !== undefined) expressions.push({ $lte: [saleTotal, maximum] });
    if (expressions.length) filter.$expr = { $and: expressions };

    const sort = { createdAt: -1, _id: -1 };
    const [[summary], latest] = await Promise.all([
      Sale.aggregate([
        { $match: filter },
        { $group: { _id: null, totalCount: { $sum: 1 }, totalAmount: { $sum: saleTotal } } },
      ]),
      Sale.findOne(owner).sort(sort).select("_id").lean(),
    ]);
    const totalCount = summary?.totalCount ?? 0;
    const lastPage = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
    const currentPage = Math.min(pageNumber, lastPage);
    const sales = totalCount === 0 ? [] : await Sale.find(filter)
      .sort(sort)
      .skip((currentPage - 1) * PAGE_SIZE)
      .limit(PAGE_SIZE)
      .select("numeroOrden createdAt total subtotal metodoPago estado items.nombre items.cantidad items.precio items.tipo")
      .lean();

    return res.json({
      sales,
      page: currentPage,
      pageSize: PAGE_SIZE,
      totalCount,
      totalAmount: summary?.totalAmount ?? 0,
      latestId: latest?._id ?? null,
    });
  } catch (error) {
    console.error("Error consultando el historial paginado:", error);
    return res.status(500).json({ message: "No se pudo consultar el historial." });
  }
}
