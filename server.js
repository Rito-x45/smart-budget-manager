const express = require("express");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");

const app = express();
const PORT = process.env.PORT || 3000;

if (!process.env.DATABASE_URL) {
  console.warn("AVISO: Define la variable de entorno DATABASE_URL antes de iniciar el servidor.");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

function hashPassword(pwd) {
  return crypto.createHash("sha256").update(String(pwd)).digest("hex");
}

// ==========================================
// 1. REGISTRO E INICIO DE SESIÓN
// ==========================================
app.post("/api/usuarios/registro", async (req, res) => {
  const { nombre, correo, contrasena } = req.body;
  if (!nombre || !correo || !contrasena) {
    return res.status(400).json({ error: "Todos los campos son obligatorios." });
  }

  try {
    const existe = await pool.query(
      "SELECT idusuario FROM usuario WHERE LOWER(correo) = LOWER($1)",
      [correo.trim()]
    );
    if (existe.rows.length > 0) {
      return res.status(409).json({ error: "Ese correo electrónico ya está registrado." });
    }

    const resInsert = await pool.query(
      `INSERT INTO usuario (nombre, correo, contrasena)
       VALUES ($1, $2, $3)
       RETURNING idusuario, nombre, correo`,
      [nombre.trim(), correo.trim().toLowerCase(), hashPassword(contrasena)]
    );

    const u = resInsert.rows[0];
    res.status(201).json({
      idUsuario: u.idusuario,
      nombre: u.nombre,
      correo: u.correo
    });
  } catch (err) {
    console.error("Error en registro:", err);
    res.status(500).json({ error: "Error al registrar usuario en la base de datos." });
  }
});

app.post("/api/usuarios/login", async (req, res) => {
  const { correo, contrasena } = req.body;
  if (!correo || !contrasena) {
    return res.status(400).json({ error: "Ingresa tu correo y contraseña." });
  }

  try {
    const resUser = await pool.query(
      "SELECT idusuario, nombre, correo, contrasena FROM usuario WHERE LOWER(correo) = LOWER($1)",
      [correo.trim()]
    );

    if (resUser.rows.length === 0) {
      return res.status(401).json({ error: "Correo o contraseña incorrectos." });
    }

    const u = resUser.rows[0];
    const hashIngresado = hashPassword(contrasena);

    if (u.contrasena !== hashIngresado && u.contrasena !== contrasena) {
      return res.status(401).json({ error: "Correo o contraseña incorrectos." });
    }

    res.json({
      idUsuario: u.idusuario,
      nombre: u.nombre,
      correo: u.correo
    });
  } catch (err) {
    console.error("Error en login:", err);
    res.status(500).json({ error: "Error al iniciar sesión." });
  }
});

// ==========================================
// 2. CARGA COMPLETA DE DATOS DEL USUARIO
// ==========================================
app.get("/api/datos/:idUsuario", async (req, res) => {
  const idUsuario = Number(req.params.idUsuario);
  if (!idUsuario) return res.status(400).json({ error: "ID de usuario inválido." });

  try {
    const [catsRes, almsRes, trnsRes, trfsRes, presRes, pcatRes] = await Promise.all([
      pool.query(
        `SELECT idcategoria, nombrecategoria, esajuste, descripcion, idtipomovimiento
         FROM categoria
         ORDER BY idcategoria`
      ),
      pool.query(
        `SELECT idalmacen, nombrealmacen, saldoinicial, activo, idusuario, idinstitucion, idtipoalmacen
         FROM almacen
         WHERE idusuario = $1 AND activo = 'S'
         ORDER BY idalmacen`,
        [idUsuario]
      ),
      pool.query(
        `SELECT idtransaccion, TO_CHAR(fechamovimiento, 'YYYY-MM-DD') AS fecha,
                valormonto, detalleconcepto, idusuario, idcategoria, idalmacen
         FROM transaccion
         WHERE idusuario = $1
         ORDER BY fechamovimiento DESC, idtransaccion DESC`,
        [idUsuario]
      ),
      pool.query(
        `SELECT idtransferencia, TO_CHAR(fechamovimiento, 'YYYY-MM-DD') AS fecha,
                valormonto, detalleconcepto, idusuario, idalmacenorigen, idalmacendestino
         FROM transferencia
         WHERE idusuario = $1
         ORDER BY fechamovimiento DESC, idtransferencia DESC`,
        [idUsuario]
      ),
      pool.query(
        `SELECT idpresupuesto, anioperiodo, mesperiodo, montotopeproyectado,
                umbralalertapreventiva, umbralalertacritica, idusuario
         FROM presupuesto
         WHERE idusuario = $1
         ORDER BY anioperiodo DESC, mesperiodo DESC`,
        [idUsuario]
      ),
      pool.query(
        `SELECT pc.idpresupuesto, pc.idcategoria, pc.montoasignado
         FROM presupuesto_categoria pc
         JOIN presupuesto p ON pc.idpresupuesto = p.idpresupuesto
         WHERE p.idusuario = $1`,
        [idUsuario]
      )
    ]);

    res.json({
      categorias: catsRes.rows.map((c) => ({
        idCategoria: c.idcategoria,
        nombreCategoria: c.nombrecategoria,
        esAjuste: c.esajuste,
        descripcion: c.descripcion || "",
        idTipoMovimiento: c.idtipomovimiento
      })),
      almacenes: almsRes.rows.map((a) => ({
        idAlmacen: a.idalmacen,
        nombreAlmacen: a.nombrealmacen,
        saldoInicial: Number(a.saldoinicial),
        activo: a.activo,
        idUsuario: a.idusuario,
        idInstitucion: a.idinstitucion,
        idTipoAlmacen: a.idtipoalmacen
      })),
      transacciones: trnsRes.rows.map((t) => ({
        idTransaccion: t.idtransaccion,
        fecha: t.fecha,
        monto: Number(t.valormonto),
        detalle: t.detalleconcepto,
        idUsuario: t.idusuario,
        idCategoria: t.idcategoria,
        idAlmacen: t.idalmacen
      })),
      transferencias: trfsRes.rows.map((tr) => ({
        idTransferencia: tr.idtransferencia,
        fecha: tr.fecha,
        monto: Number(tr.valormonto),
        detalle: tr.detalleconcepto || "",
        idUsuario: tr.idusuario,
        idOrigen: tr.idalmacenorigen,
        idDestino: tr.idalmacendestino
      })),
      presupuestos: presRes.rows.map((p) => ({
        idPresupuesto: p.idpresupuesto,
        anio: p.anioperiodo,
        mes: p.mesperiodo,
        tope: Number(p.montotopeproyectado),
        preventiva: p.umbralalertapreventiva,
        critica: p.umbralalertacritica,
        idUsuario: p.idusuario
      })),
      presupuestosCategorias: pcatRes.rows.map((pc) => ({
        idPresupuesto: pc.idpresupuesto,
        idCategoria: pc.idcategoria,
        montoAsignado: Number(pc.montoasignado)
      }))
    });
  } catch (err) {
    console.error("Error al cargar datos del usuario:", err);
    res.status(500).json({ error: "Error al consultar la base de datos." });
  }
});

// ==========================================
// 3. CATÁLOGOS (CATEGORÍA Y ALMACÉN)
// ==========================================
app.post("/api/categorias", async (req, res) => {
  const { nombreCategoria, esAjuste, descripcion, idTipoMovimiento } = req.body;
  try {
    const result = await pool.query(
      `INSERT INTO categoria (nombrecategoria, esajuste, descripcion, idtipomovimiento)
       VALUES ($1, $2, $3, $4)
       RETURNING idcategoria`,
      [nombreCategoria.trim(), esAjuste || "N", descripcion || null, Number(idTipoMovimiento)]
    );
    res.status(201).json({ idCategoria: result.rows[0].idcategoria });
  } catch (err) {
    console.error("Error al guardar categoría:", err);
    res.status(400).json({ error: "No se pudo guardar la categoría (verifica que el nombre no esté repetido)." });
  }
});

app.post("/api/almacenes", async (req, res) => {
  const { nombreAlmacen, saldoInicial, idUsuario, idInstitucion, idTipoAlmacen } = req.body;
  try {
    const inst = idInstitucion ? Number(idInstitucion) : null;
    const result = await pool.query(
      `INSERT INTO almacen (nombrealmacen, saldoinicial, activo, idusuario, idinstitucion, idtipoalmacen)
       VALUES ($1, $2, 'S', $3, $4, $5)
       RETURNING idalmacen`,
      [nombreAlmacen.trim(), Number(saldoInicial) || 0, Number(idUsuario), inst, Number(idTipoAlmacen)]
    );
    res.status(201).json({ idAlmacen: result.rows[0].idalmacen });
  } catch (err) {
    console.error("Error al guardar almacén:", err);
    res.status(400).json({ error: "No se pudo guardar el almacén." });
  }
});

// ==========================================
// 4. TRANSACCIONES Y TRANSFERENCIAS
// ==========================================
app.post("/api/transacciones", async (req, res) => {
  const { fecha, monto, detalle, idUsuario, idCategoria, idAlmacen } = req.body;
  try {
    const result = await pool.query(
      `INSERT INTO transaccion (fechamovimiento, valormonto, detalleconcepto, idusuario, idcategoria, idalmacen)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING idtransaccion`,
      [fecha, Number(monto), detalle.trim(), Number(idUsuario), Number(idCategoria), Number(idAlmacen)]
    );
    res.status(201).json({ idTransaccion: result.rows[0].idtransaccion });
  } catch (err) {
    console.error("Error al registrar transacción:", err);
    res.status(400).json({ error: "No se pudo registrar la transacción." });
  }
});

app.post("/api/transferencias", async (req, res) => {
  const { fecha, monto, detalle, idUsuario, idOrigen, idDestino } = req.body;
  if (Number(idOrigen) === Number(idDestino)) {
    return res.status(400).json({ error: "El almacén de origen y destino deben ser distintos." });
  }
  try {
    const result = await pool.query(
      `INSERT INTO transferencia (fechamovimiento, valormonto, detalleconcepto, idusuario, idalmacenorigen, idalmacendestino)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING idtransferencia`,
      [fecha, Number(monto), detalle ? detalle.trim() : null, Number(idUsuario), Number(idOrigen), Number(idDestino)]
    );
    res.status(201).json({ idTransferencia: result.rows[0].idtransferencia });
  } catch (err) {
    console.error("Error al registrar transferencia:", err);
    res.status(400).json({ error: "No se pudo registrar la transferencia." });
  }
});

// ==========================================
// 5. PRESUPUESTOS Y LÍMITES POR CATEGORÍA
// ==========================================
app.post("/api/presupuestos", async (req, res) => {
  const { anio, mes, tope, preventiva, critica, idUsuario } = req.body;
  try {
    const result = await pool.query(
      `INSERT INTO presupuesto (anioperiodo, mesperiodo, montotopeproyectado, umbralalertapreventiva, umbralalertacritica, idusuario)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (idusuario, anioperiodo, mesperiodo)
       DO UPDATE SET
         montotopeproyectado = EXCLUDED.montotopeproyectado,
         umbralalertapreventiva = EXCLUDED.umbralalertapreventiva,
         umbralalertacritica = EXCLUDED.umbralalertacritica
       RETURNING idpresupuesto`,
      [Number(anio), Number(mes), Number(tope), Number(preventiva), Number(critica), Number(idUsuario)]
    );
    res.status(201).json({ idPresupuesto: result.rows[0].idpresupuesto });
  } catch (err) {
    console.error("Error al guardar presupuesto:", err);
    res.status(400).json({ error: "Verifica que la alerta preventiva sea menor que la crítica y los montos sean positivos." });
  }
});

app.post("/api/presupuestos-categoria", async (req, res) => {
  const { idPresupuesto, idCategoria, montoAsignado } = req.body;
  try {
    await pool.query(
      `INSERT INTO presupuesto_categoria (idpresupuesto, idcategoria, montoasignado)
       VALUES ($1, $2, $3)
       ON CONFLICT (idpresupuesto, idcategoria)
       DO UPDATE SET montoasignado = EXCLUDED.montoasignado`,
      [Number(idPresupuesto), Number(idCategoria), Number(montoAsignado)]
    );
    res.status(201).json({ ok: true });
  } catch (err) {
    console.error("Error al asignar límite por categoría:", err);
    res.status(400).json({ error: "No se pudo asignar el límite por categoría." });
  }
});

// Cualquier otra ruta devuelve el frontend
app.use((req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`Smart Budget Manager corriendo en http://localhost:${PORT}`);
});