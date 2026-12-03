require("dotenv").config();
const dns = require("dns");
dns.setServers(["8.8.8.8", "1.1.1.1"]);

const express = require("express");
const cors = require("cors");
const path = require("path");
const { MongoClient, ObjectId } = require("mongodb");

const app = express();
const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.DB_NAME || "RapidExpressSV";

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

let db;

async function connectDB() {
  const client = new MongoClient(MONGODB_URI);
  await client.connect();
  db = client.db(DB_NAME);
  console.log(`Conectado a MongoDB Atlas - Base de datos: ${DB_NAME}`);
}

function buildCrud(collectionName, transformBody = (b) => b) {
  const router = express.Router();

  router.get("/", async (req, res) => {
    try {
      const docs = await db.collection(collectionName).find().toArray();
      res.json(docs);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get("/:id", async (req, res) => {
    try {
      if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "ID inválido" });
      const doc = await db.collection(collectionName).findOne({ _id: new ObjectId(req.params.id) });
      if (!doc) return res.status(404).json({ error: "No encontrado" });
      res.json(doc);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post("/", async (req, res) => {
    try {
      const payload = transformBody(req.body, true);
      const result = await db.collection(collectionName).insertOne(payload);
      res.status(201).json({ _id: result.insertedId, ...payload });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.put("/:id", async (req, res) => {
    try {
      if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "ID inválido" });
      const payload = transformBody(req.body, false);
      const result = await db.collection(collectionName).findOneAndUpdate(
        { _id: new ObjectId(req.params.id) },
        { $set: payload },
        { returnDocument: "after" }
      );
      if (!result) return res.status(404).json({ error: "No encontrado" });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  router.delete("/:id", async (req, res) => {
    try {
      if (!ObjectId.isValid(req.params.id)) return res.status(400).json({ error: "ID inválido" });
      const result = await db.collection(collectionName).deleteOne({ _id: new ObjectId(req.params.id) });
      if (result.deletedCount === 0) return res.status(404).json({ error: "No encontrado" });
      res.json({ eliminado: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}

app.use("/api/clientes", buildCrud("clientes", (body, isNew) => {
  const doc = {
    nombre_completo: body.nombre_completo,
    dui: body.dui,
    telefono: body.telefono,
    correo: body.correo,
    direccion: {
      departamento: body.departamento || body.direccion?.departamento || "",
      municipio: body.municipio || body.direccion?.municipio || "",
      colonia: body.colonia || body.direccion?.colonia || "",
      detalle: body.detalle || body.direccion?.detalle || ""
    }
  };
  if (isNew) {
    doc.creado_en = new Date();
    doc.auditoria = [];
  }
  return doc;
}));

app.use("/api/repartidores", buildCrud("repartidores", (body) => {
  let zonas = body.zonas_asignadas || [];
  if (typeof body.zona_texto === "string" && body.zona_texto.includes(",")) {
    const [dep, mun] = body.zona_texto.split(",").map((s) => s.trim());
    zonas = [{ departamento: dep, municipio: mun || dep }];
  }
  return {
    nombre: body.nombre,
    licencia: body.licencia,
    telefono: body.telefono,
    activo: body.activo === true || body.activo === "true",
    zonas_asignadas: zonas
  };
}));

app.use("/api/envios", buildCrud("envios", (body, isNew) => {
  const doc = {
    codigo_rastreo: body.codigo_rastreo || `REX-${Date.now()}`,
    direccion_destino: {
      departamento: body.departamento || body.direccion_destino?.departamento || "",
      municipio: body.municipio || body.direccion_destino?.municipio || "",
      colonia: body.colonia || body.direccion_destino?.colonia || "",
      detalle: body.detalle || body.direccion_destino?.detalle || ""
    },
    peso_kg: Number(body.peso_kg || 0),
    costo_envio: Number(body.costo_envio || 0),
    estado: body.estado || "pendiente"
  };
  if (body.id_cliente && ObjectId.isValid(body.id_cliente)) doc.id_cliente = new ObjectId(body.id_cliente);
  if (body.id_repartidor_asignado && ObjectId.isValid(body.id_repartidor_asignado)) {
    doc.id_repartidor_asignado = new ObjectId(body.id_repartidor_asignado);
  }
  if (isNew) {
    doc.fecha_envio = new Date();
    doc.historial_estados = [
      {
        estado: doc.estado,
        fecha_cambio: new Date(),
        ubicacion: doc.direccion_destino.departamento,
        comentario: "Registrado desde API"
      }
    ];
  }
  return doc;
}));

app.get("/api/busquedas/envios-activos", async (req, res) => {
  try {
    const { estado, departamento, costoMin, costoMax } = req.query;
    const filtro = {
      estado: estado && ["pendiente", "en_ruta"].includes(estado)
        ? estado
        : { $in: ["pendiente", "en_ruta"] }
    };
    if (departamento) {
      filtro["direccion_destino.departamento"] = { $regex: departamento, $options: "i" };
    }
    if (costoMin || costoMax) {
      filtro.costo_envio = {};
      if (costoMin) filtro.costo_envio.$gte = Number(costoMin);
      if (costoMax) filtro.costo_envio.$lte = Number(costoMax);
    }
    const resultados = await db.collection("envios").find(filtro).sort({ fecha_envio: -1 }).toArray();
    res.json(resultados);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/busquedas/repartidores-zona", async (req, res) => {
  try {
    const { activo, departamento, municipio } = req.query;
    const filtro = {};
    if (activo !== undefined && activo !== "") {
      filtro.activo = activo === "true";
    } else {
      filtro.activo = true;
    }
    const elemMatch = {};
    if (departamento) elemMatch.departamento = { $regex: departamento, $options: "i" };
    if (municipio) elemMatch.municipio = { $regex: municipio, $options: "i" };
    if (Object.keys(elemMatch).length > 0) {
      filtro.zonas_asignadas = { $elemMatch: elemMatch };
    }
    const resultados = await db.collection("repartidores").find(filtro).toArray();
    res.json(resultados);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/busquedas/pagos-revision", async (req, res) => {
  try {
    const { estado_pago, metodo_pago, montoMin, montoMax } = req.query;
    const filtro = {
      estado_pago: estado_pago || { $in: ["pendiente", "fallido"] }
    };
    if (metodo_pago) filtro.metodo_pago = metodo_pago;
    if (montoMin || montoMax) {
      filtro.monto = {};
      if (montoMin) filtro.monto.$gte = Number(montoMin);
      if (montoMax) filtro.monto.$lte = Number(montoMax);
    }
    const resultados = await db.collection("pagos").aggregate([
      { $match: filtro },
      { $lookup: { from: "clientes", localField: "id_cliente", foreignField: "_id", as: "cliente" } },
      { $unwind: { path: "$cliente", preserveNullAndEmptyArrays: true } },
      {
        $project: {
          monto: 1,
          metodo_pago: 1,
          estado_pago: 1,
          fecha: 1,
          cliente: { $ifNull: ["$cliente.nombre_completo", "Sin cliente"] }
        }
      },
      { $sort: { fecha: -1 } }
    ]).toArray();
    res.json(resultados);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/busquedas/top-clientes", async (req, res) => {
  try {
    const minEnvios = Number(req.query.minEnvios || 1);
    const resultados = await db.collection("envios").aggregate([
      {
        $group: {
          _id: "$id_cliente",
          total_envios: { $sum: 1 },
          costo_acumulado: { $sum: "$costo_envio" }
        }
      },
      { $match: { total_envios: { $gte: minEnvios } } },
      { $lookup: { from: "clientes", localField: "_id", foreignField: "_id", as: "cliente" } },
      { $unwind: "$cliente" },
      {
        $project: {
          _id: 0,
          id_cliente: "$_id",
          nombre_completo: "$cliente.nombre_completo",
          dui: "$cliente.dui",
          total_envios: 1,
          costo_acumulado: { $round: ["$costo_acumulado", 2] }
        }
      },
      { $sort: { total_envios: -1, costo_acumulado: -1 } }
    ]).toArray();
    res.json(resultados);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/busquedas/top-repartidores", async (req, res) => {
  try {
    const minEntregados = Number(req.query.minEntregados || 1);
    const resultados = await db.collection("repartidores").aggregate([
      {
        $lookup: {
          from: "envios",
          localField: "_id",
          foreignField: "id_repartidor_asignado",
          as: "envios"
        }
      },
      {
        $project: {
          _id: 0,
          nombre: 1,
          telefono: 1,
          activo: 1,
          total_asignados: { $size: "$envios" },
          envios_entregados: {
            $size: {
              $filter: {
                input: "$envios",
                as: "e",
                cond: { $eq: ["$$e.estado", "entregado"] }
              }
            }
          }
        }
      },
      { $match: { envios_entregados: { $gte: minEntregados } } },
      { $sort: { envios_entregados: -1 } }
    ]).toArray();
    res.json(resultados);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

connectDB()
  .then(() => {
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Servidor corriendo en http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error("Error al conectar con MongoDB:", err);
    process.exit(1);
  });