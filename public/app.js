const estadoInicial = {
  usuario: null, // { idUsuario, nombre, correo }
  tiposMovimiento: [
    { idTipoMovimiento: 1, nombreTipo: "Ingreso", signoMatematico: 1 },
    { idTipoMovimiento: 2, nombreTipo: "Egreso", signoMatematico: -1 }
  ],
  almacenes: [],
  categorias: [],
  transacciones: [],
  transferencias: [],
  presupuestos: [],
  presupuestosCategorias: []
};

function clonar(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function cargarSesionGuardada() {
  try {
    const raw = sessionStorage.getItem("sbm_usuario_activo");
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

let db = clonar(estadoInicial);
db.usuario = cargarSesionGuardada();

let gIngresos = null;
let gEgresos = null;
let gAhorro = null;

function guardarSesion(usuarioObj) {
  db.usuario = usuarioObj;
  try {
    if (usuarioObj) {
      sessionStorage.setItem("sbm_usuario_activo", JSON.stringify(usuarioObj));
    } else {
      sessionStorage.removeItem("sbm_usuario_activo");
    }
  } catch (e) {
    // Ignorar si sessionStorage no está disponible
  }
}

// ==========================================
// HELPERS DE NEGOCIO Y FORMATO
// ==========================================
function esCategoriaAjuste(cat) {
  if (!cat) return false;
  return cat.esAjuste === "S" || cat.esAjuste === "1" || cat.esAjuste === 1 || cat.esAjuste === true;
}

function evaluarMonto(valorRaw) {
  if (typeof valorRaw === "number") return valorRaw;
  const limpio = String(valorRaw || "").trim().replace(/^=/, "");
  if (!limpio) return NaN;
  if (!/^[0-9+\-*/().\s]+$/.test(limpio)) return NaN;

  try {
    const tokens = limpio.match(/\d+(?:\.\d+)?|[+\-*/()]/g);
    if (!tokens) return NaN;
    let pos = 0;

    function parseExpr() {
      let val = parseTerm();
      while (tokens[pos] === "+" || tokens[pos] === "-") {
        const op = tokens[pos++];
        const right = parseTerm();
        val = op === "+" ? val + right : val - right;
      }
      return val;
    }

    function parseTerm() {
      let val = parseFactor();
      while (tokens[pos] === "*" || tokens[pos] === "/") {
        const op = tokens[pos++];
        const right = parseFactor();
        if (op === "/" && right === 0) return NaN;
        val = op === "*" ? val * right : val / right;
      }
      return val;
    }

    function parseFactor() {
      if (tokens[pos] === "+") {
        pos++;
        return parseFactor();
      }
      if (tokens[pos] === "-") {
        pos++;
        return -parseFactor();
      }
      if (tokens[pos] === "(") {
        pos++;
        const val = parseExpr();
        if (tokens[pos++] !== ")") return NaN;
        return val;
      }
      const num = parseFloat(tokens[pos++]);
      return isNaN(num) ? NaN : num;
    }

    const resultado = parseExpr();
    if (pos !== tokens.length || typeof resultado !== "number" || !isFinite(resultado)) {
      return NaN;
    }
    return Math.round(resultado * 100) / 100;
  } catch (e) {
    return NaN;
  }
}

function formatoMoneda(num) {
  return "$" + Number(num || 0).toLocaleString("es-MX", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function evaluarNivelAlerta(pct, preventiva, critica) {
  if (pct >= 100) return { etiqueta: "EXCEDIDO", color: "#dc2626" };
  if (pct >= critica) return { etiqueta: "CRÍTICA", color: "#ea580c" };
  if (pct >= preventiva) return { etiqueta: "PREVENTIVA", color: "#d97706" };
  return { etiqueta: "NORMAL", color: "#0f766e" };
}

// ==========================================
// CONEXIÓN CON POSTGRESQL EN RENDER (/api/...)
// ==========================================
async function apiFetch(url, options = {}) {
  const resp = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...options
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(data.error || "Error de comunicación con el servidor.");
  }
  return data;
}

async function sincronizarDatosUsuario() {
  if (!db.usuario || !db.usuario.idUsuario) return;
  try {
    const datos = await apiFetch("/api/datos/" + db.usuario.idUsuario);
    db.categorias = datos.categorias || [];
    db.almacenes = datos.almacenes || [];
    db.transacciones = datos.transacciones || [];
    db.transferencias = datos.transferencias || [];
    db.presupuestos = datos.presupuestos || [];
    db.presupuestosCategorias = datos.presupuestosCategorias || [];
    renderTodo();
  } catch (err) {
    console.error("Error al sincronizar datos desde PostgreSQL:", err);
  }
}

// ==========================================
// REFERENCIAS DOM Y AUTENTICACIÓN
// ==========================================
const loginView = document.getElementById("login-view");
const appView = document.getElementById("app-view");
const loginForm = document.getElementById("login-form");
const registerForm = document.getElementById("register-form");
const btnIrRegistro = document.getElementById("btn-ir-registro");
const btnIrLogin = document.getElementById("btn-ir-login");
const authMensaje = document.getElementById("auth-mensaje");
const btnCerrarSesion = document.getElementById("btn-cerrar-sesion");
const filtroMes = document.getElementById("filtro-mes");

function mostrarMensajeAuth(texto, tipo = "error") {
  if (!authMensaje) return;
  authMensaje.textContent = texto;
  authMensaje.classList.remove("hidden", "auth-message--error", "auth-message--success");
  authMensaje.classList.add(tipo === "success" ? "auth-message--success" : "auth-message--error");
}

function limpiarMensajeAuth() {
  if (!authMensaje) return;
  authMensaje.textContent = "";
  authMensaje.classList.add("hidden");
  authMensaje.classList.remove("auth-message--error", "auth-message--success");
}

function alternarFormularioAuth(modoRegistro) {
  limpiarMensajeAuth();
  if (modoRegistro) {
    if (loginForm) loginForm.classList.add("hidden");
    if (registerForm) registerForm.classList.remove("hidden");
  } else {
    if (registerForm) registerForm.classList.add("hidden");
    if (loginForm) loginForm.classList.remove("hidden");
  }
}

async function mostrarApp(usuarioObj) {
  guardarSesion(usuarioObj);
  const spanUsuario = document.getElementById("usuario-activo");
  if (spanUsuario) {
    spanUsuario.textContent = usuarioObj.nombre
      ? usuarioObj.nombre + " (" + usuarioObj.correo + ")"
      : usuarioObj.correo;
  }
  if (loginView) loginView.classList.add("hidden");
  if (appView) appView.classList.remove("hidden");

  renderTodo();
  await sincronizarDatosUsuario();
}

function mostrarLogin() {
  guardarSesion(null);
  db = clonar(estadoInicial);
  if (loginForm) loginForm.reset();
  if (registerForm) registerForm.reset();
  alternarFormularioAuth(false);
  if (appView) appView.classList.add("hidden");
  if (loginView) loginView.classList.remove("hidden");
}

if (btnIrRegistro) {
  btnIrRegistro.addEventListener("click", () => alternarFormularioAuth(true));
}

if (btnIrLogin) {
  btnIrLogin.addEventListener("click", () => alternarFormularioAuth(false));
}

if (loginForm) {
  loginForm.addEventListener("submit", async function (e) {
    e.preventDefault();
    limpiarMensajeAuth();
    const correo = document.getElementById("correo").value.trim().toLowerCase();
    const contrasena = document.getElementById("contrasena").value;

    try {
      const usuario = await apiFetch("/api/usuarios/login", {
        method: "POST",
        body: JSON.stringify({ correo, contrasena })
      });
      await mostrarApp(usuario);
    } catch (err) {
      mostrarMensajeAuth(err.message, "error");
    }
  });
}

if (registerForm) {
  registerForm.addEventListener("submit", async function (e) {
    e.preventDefault();
    limpiarMensajeAuth();
    const nombre = document.getElementById("reg-nombre").value.trim();
    const correo = document.getElementById("reg-correo").value.trim().toLowerCase();
    const contrasena = document.getElementById("reg-contrasena").value;
    const confirmar = document.getElementById("reg-confirmar").value;

    if (contrasena !== confirmar) {
      mostrarMensajeAuth("Las contraseñas no coinciden.", "error");
      return;
    }

    try {
      const usuario = await apiFetch("/api/usuarios/registro", {
        method: "POST",
        body: JSON.stringify({ nombre, correo, contrasena })
      });
      mostrarMensajeAuth("Cuenta creada con éxito. Entrando...", "success");
      await mostrarApp(usuario);
    } catch (err) {
      mostrarMensajeAuth(err.message, "error");
    }
  });
}

if (btnCerrarSesion) {
  btnCerrarSesion.addEventListener("click", mostrarLogin);
}

// ==========================================
// FORMULARIOS DE CATÁLOGOS
// ==========================================
const formCategoria = document.getElementById("form-categoria");
if (formCategoria) {
  formCategoria.addEventListener("submit", async function (e) {
    e.preventDefault();
    const nombreCategoria = document.getElementById("cat-nombre").value.trim();
    const idTipoMovimiento = Number(document.getElementById("cat-tipo").value);
    const esAjuste = document.getElementById("cat-ajuste").value;
    const descripcion = document.getElementById("cat-descripcion").value.trim();

    if (!nombreCategoria) return;

    try {
      await apiFetch("/api/categorias", {
        method: "POST",
        body: JSON.stringify({ nombreCategoria, idTipoMovimiento, esAjuste, descripcion })
      });
      formCategoria.reset();
      await sincronizarDatosUsuario();
    } catch (err) {
      alert(err.message);
    }
  });
}

const formAlmacen = document.getElementById("form-almacen");
if (formAlmacen) {
  formAlmacen.addEventListener("submit", async function (e) {
    e.preventDefault();
    const nombreAlmacen = document.getElementById("alm-nombre").value.trim();
    const saldoInicial = parseFloat(document.getElementById("alm-saldo").value) || 0;
    const idTipoAlmacen = Number(document.getElementById("alm-tipo").value);
    const idInstitucion = document.getElementById("alm-institucion").value;

    if (!nombreAlmacen) return;

    try {
      await apiFetch("/api/almacenes", {
        method: "POST",
        body: JSON.stringify({
          nombreAlmacen,
          saldoInicial,
          idUsuario: db.usuario.idUsuario,
          idTipoAlmacen,
          idInstitucion
        })
      });
      formAlmacen.reset();
      await sincronizarDatosUsuario();
    } catch (err) {
      alert(err.message);
    }
  });
}

// ==========================================
// FORMULARIOS DE MOVIMIENTOS Y TRANSFERENCIAS
// ==========================================
const formTransaccion = document.getElementById("form-transaccion");
if (formTransaccion) {
  formTransaccion.addEventListener("submit", async function (e) {
    e.preventDefault();
    const fecha = document.getElementById("trn-fecha").value;
    const idCategoria = Number(document.getElementById("trn-categoria").value);
    const detalle = document.getElementById("trn-detalle").value.trim();
    const idAlmacen = Number(document.getElementById("trn-almacen").value);
    const monto = evaluarMonto(document.getElementById("trn-monto").value);

    if (!fecha || isNaN(idCategoria) || isNaN(idAlmacen) || !detalle) {
      alert("Completa todos los campos de la transacción.");
      return;
    }
    if (isNaN(monto) || monto <= 0) {
      alert("El monto debe ser un número mayor a 0.");
      return;
    }

    try {
      await apiFetch("/api/transacciones", {
        method: "POST",
        body: JSON.stringify({
          fecha,
          monto,
          detalle,
          idUsuario: db.usuario.idUsuario,
          idCategoria,
          idAlmacen
        })
      });
      formTransaccion.reset();
      await sincronizarDatosUsuario();
    } catch (err) {
      alert(err.message);
    }
  });
}

const formTransferencia = document.getElementById("form-transferencia");
if (formTransferencia) {
  formTransferencia.addEventListener("submit", async function (e) {
    e.preventDefault();
    const fecha = document.getElementById("trf-fecha").value;
    const idOrigen = Number(document.getElementById("trf-origen").value);
    const idDestino = Number(document.getElementById("trf-destino").value);
    const monto = evaluarMonto(document.getElementById("trf-monto").value);
    const detalle = document.getElementById("trf-detalle").value.trim() || "Transferencia entre almacenes";

    if (idOrigen === idDestino) {
      alert("El almacén de origen y el almacén destino deben ser distintos.");
      return;
    }
    if (isNaN(monto) || monto <= 0) {
      alert("El monto de transferencia debe ser mayor a 0.");
      return;
    }

    try {
      await apiFetch("/api/transferencias", {
        method: "POST",
        body: JSON.stringify({
          fecha,
          monto,
          detalle,
          idUsuario: db.usuario.idUsuario,
          idOrigen,
          idDestino
        })
      });
      formTransferencia.reset();
      await sincronizarDatosUsuario();
    } catch (err) {
      alert(err.message);
    }
  });
}

// ==========================================
// FORMULARIOS DE PRESUPUESTO
// ==========================================
const formPresupuesto = document.getElementById("form-presupuesto");
if (formPresupuesto) {
  formPresupuesto.addEventListener("submit", async function (e) {
    e.preventDefault();
    const anio = Number(document.getElementById("pre-anio").value);
    const mes = Number(document.getElementById("pre-mes").value);
    const tope = parseFloat(document.getElementById("pre-tope").value);
    const preventiva = Number(document.getElementById("pre-preventiva").value);
    const critica = Number(document.getElementById("pre-critica").value);

    if (preventiva >= critica) {
      alert("La alerta preventiva (%) debe ser menor que la alerta crítica (%).");
      return;
    }
    if (isNaN(tope) || tope <= 0) {
      alert("El tope proyectado debe ser mayor a 0.");
      return;
    }

    try {
      await apiFetch("/api/presupuestos", {
        method: "POST",
        body: JSON.stringify({
          anio,
          mes,
          tope,
          preventiva,
          critica,
          idUsuario: db.usuario.idUsuario
        })
      });
      await sincronizarDatosUsuario();
    } catch (err) {
      alert(err.message);
    }
  });
}

const formPresupuestoCat = document.getElementById("form-presupuesto-categoria");
if (formPresupuestoCat) {
  formPresupuestoCat.addEventListener("submit", async function (e) {
    e.preventDefault();
    const anio = Number(document.getElementById("pre-anio").value);
    const mes = Number(document.getElementById("pre-mes").value);
    const idCategoria = Number(document.getElementById("pca-categoria").value);
    const montoAsignado = parseFloat(document.getElementById("pca-monto").value);

    const presupuestoActual = db.presupuestos.find(
      (p) => p.anio === anio && p.mes === mes
    );

    if (!presupuestoActual) {
      alert("Primero guarda el presupuesto mensual general para " + anio + "-" + String(mes).padStart(2, "0") + ".");
      return;
    }
    if (isNaN(montoAsignado) || montoAsignado <= 0) {
      alert("El monto asignado debe ser mayor a 0.");
      return;
    }

    try {
      await apiFetch("/api/presupuestos-categoria", {
        method: "POST",
        body: JSON.stringify({
          idPresupuesto: presupuestoActual.idPresupuesto,
          idCategoria,
          montoAsignado
        })
      });
      formPresupuestoCat.reset();
      await sincronizarDatosUsuario();
    } catch (err) {
      alert(err.message);
    }
  });
}

if (filtroMes) {
  filtroMes.addEventListener("change", function () {
    renderGraficas();
    renderIndicadores();
    renderPresupuesto();
  });
}

// ==========================================
// RENDERIZADO DE SELECTS, TABLAS Y BALANCES
// ==========================================
function poblarSelects() {
  const optsTodasCats = db.categorias.length
    ? db.categorias
        .map((c) => `<option value="${c.idCategoria}">${c.nombreCategoria}</option>`)
        .join("")
    : '<option value="">Crea una categoría primero</option>';

  const catsEgresoOrdinario = db.categorias.filter(
    (c) => c.idTipoMovimiento === 2 && !esCategoriaAjuste(c)
  );
  const optsCatsEgresoOrdinario = catsEgresoOrdinario.length
    ? catsEgresoOrdinario
        .map((c) => `<option value="${c.idCategoria}">${c.nombreCategoria}</option>`)
        .join("")
    : '<option value="">Sin categorías de egreso</option>';

  const optsAlmacenes = db.almacenes.length
    ? db.almacenes
        .map((a) => `<option value="${a.idAlmacen}">${a.nombreAlmacen}</option>`)
        .join("")
    : '<option value="">Crea un almacén primero</option>';

  const trnCat = document.getElementById("trn-categoria");
  const trnAlm = document.getElementById("trn-almacen");
  const trfOri = document.getElementById("trf-origen");
  const trfDes = document.getElementById("trf-destino");
  const pcaCat = document.getElementById("pca-categoria");

  if (trnCat) trnCat.innerHTML = optsTodasCats;
  if (trnAlm) trnAlm.innerHTML = optsAlmacenes;
  if (trfOri) trfOri.innerHTML = optsAlmacenes;
  if (trfDes) trfDes.innerHTML = optsAlmacenes;
  if (pcaCat) pcaCat.innerHTML = optsCatsEgresoOrdinario;
}

function renderTablaMensual(idTipoMov, selector) {
  const contenedor = document.querySelector(selector);
  if (!contenedor) return;

  const cats = db.categorias.filter(
    (c) => c.idTipoMovimiento === idTipoMov && !esCategoriaAjuste(c)
  );
  const idsCatsOrdinarias = new Set(cats.map((c) => c.idCategoria));

  const meses = Array.from(
    new Set(
      db.transacciones
        .filter((t) => idsCatsOrdinarias.has(t.idCategoria) && t.fecha)
        .map((t) => t.fecha.slice(0, 7))
    )
  ).sort();

  if (!meses.length) {
    contenedor.innerHTML = "<p class='hint'>Sin movimientos ordinarios registrados.</p>";
    return;
  }

  let html = '<table class="data-table"><thead><tr><th>Categoría</th>';
  meses.forEach((m) => {
    html += `<th>${m}</th>`;
  });
  html += "</tr></thead><tbody>";

  const totales = {};
  meses.forEach((m) => {
    totales[m] = 0;
  });

  cats.forEach((cat) => {
    let tieneMonto = false;
    let fila = `<tr><td>${cat.nombreCategoria}</td>`;
    meses.forEach((mes) => {
      const suma = db.transacciones
        .filter((t) => t.idCategoria === cat.idCategoria && t.fecha && t.fecha.startsWith(mes))
        .reduce((acc, t) => acc + t.monto, 0);
      if (suma > 0) tieneMonto = true;
      totales[mes] += suma;
      fila += `<td>${formatoMoneda(suma)}</td>`;
    });
    fila += "</tr>";
    if (tieneMonto) html += fila;
  });

  html += '<tr class="row-total"><td>Total</td>';
  meses.forEach((mes) => {
    html += `<td>${formatoMoneda(totales[mes])}</td>`;
  });
  html += "</tr></tbody></table>";

  contenedor.innerHTML = html;
}

function renderSaldosAlmacenes() {
  const contenedor = document.querySelector(".wallets-row");
  if (!contenedor) return;

  if (!db.almacenes.length) {
    contenedor.innerHTML = "<p class='hint'>Registra al menos un almacén en la Sección 1 para ver tus saldos.</p>";
    return;
  }

  let totalGlobal = 0;

  const cajas = db.almacenes
    .map((alm) => {
      let saldo = alm.saldoInicial;

      db.transacciones
        .filter((t) => t.idAlmacen === alm.idAlmacen)
        .forEach((t) => {
          const cat = db.categorias.find((c) => c.idCategoria === t.idCategoria);
          const tipo = cat
            ? db.tiposMovimiento.find((tm) => tm.idTipoMovimiento === cat.idTipoMovimiento)
            : null;
          const signo = tipo ? tipo.signoMatematico : -1;
          saldo += t.monto * signo;
        });

      db.transferencias.forEach((tr) => {
        if (tr.idDestino === alm.idAlmacen) saldo += tr.monto;
        if (tr.idOrigen === alm.idAlmacen) saldo -= tr.monto;
      });

      totalGlobal += saldo;

      return `
        <div class="wallet-box">
          <span>${alm.nombreAlmacen}</span>
          <strong>${formatoMoneda(saldo)}</strong>
        </div>
      `;
    })
    .join("");

  contenedor.innerHTML =
    cajas +
    `<div class="wallet-box wallet-total">
      <span>Total disponible</span>
      <strong>${formatoMoneda(totalGlobal)}</strong>
    </div>`;
}

function agruparPeriodo(idTipoMov, periodo) {
  const labels = [];
  const valores = [];
  let total = 0;

  db.categorias
    .filter((c) => c.idTipoMovimiento === idTipoMov && !esCategoriaAjuste(c))
    .forEach((cat) => {
      const suma = db.transacciones
        .filter((t) => t.idCategoria === cat.idCategoria && t.fecha && t.fecha.startsWith(periodo))
        .reduce((acc, t) => acc + t.monto, 0);
      if (suma > 0) {
        labels.push(cat.nombreCategoria);
        valores.push(suma);
        total += suma;
      }
    });

  return { labels, valores, total };
}

// ==========================================
// INDICADORES DEL TABLERO (RESUMEN, INGRESOS Y EGRESOS)
// ==========================================
function renderIndicadores() {
  const cont = document.getElementById("tabla-indicadores");
  if (!cont) return;

  const periodo = filtroMes && filtroMes.value ? filtroMes.value : "2026-12";
  const transacciones = db.transacciones;

  const mesesAnteriores = Array.from(
    new Set(
      transacciones
        .map((t) => (t.fecha ? t.fecha.slice(0, 7) : ""))
        .filter((m) => m && m < periodo)
    )
  ).sort();

  function construirBloqueIndicadores(titulo, idTipoMov) {
    const cats = db.categorias.filter(
      (c) => c.idTipoMovimiento === idTipoMov && !esCategoriaAjuste(c)
    );

    let filas = "";
    let totalMesGlobal = 0;
    let sumaPromedios = 0;

    cats.forEach((cat) => {
      const totalMes = transacciones
        .filter((t) => t.idCategoria === cat.idCategoria && t.fecha && t.fecha.startsWith(periodo))
        .reduce((acc, t) => acc + t.monto, 0);

      const montosPrevios = mesesAnteriores
        .map((m) =>
          transacciones
            .filter((t) => t.idCategoria === cat.idCategoria && t.fecha && t.fecha.startsWith(m))
            .reduce((acc, t) => acc + t.monto, 0)
        )
        .filter((v) => v > 0);

      const promedio = montosPrevios.length
        ? montosPrevios.reduce((a, b) => a + b, 0) / montosPrevios.length
        : 0;

      if (totalMes === 0 && promedio === 0) return;

      totalMesGlobal += totalMes;
      sumaPromedios += promedio;

      let variacionTxt = "Sin historial";
      if (promedio > 0) {
        const varPct = ((totalMes / promedio) - 1) * 100;
        variacionTxt = (varPct >= 0 ? "+" : "") + varPct.toFixed(2) + "%";
      }

      filas += `
        <tr>
          <td>${cat.nombreCategoria}</td>
          <td>${formatoMoneda(promedio)}</td>
          <td>${formatoMoneda(totalMes)}</td>
          <td>${variacionTxt}</td>
        </tr>
      `;
    });

    const varTotalTxt =
      sumaPromedios > 0
        ? (totalMesGlobal / sumaPromedios - 1 >= 0 ? "+" : "") +
          ((totalMesGlobal / sumaPromedios - 1) * 100).toFixed(2) +
          "%"
        : "Sin historial";

    return `
      <h4 class="sub-heading">${titulo} (${periodo})</h4>
      <table class="data-table">
        <thead><tr><th>Categoría</th><th>Promedio Histórico</th><th>Total Mes</th><th>Variación</th></tr></thead>
        <tbody>
          ${filas || '<tr><td colspan="4">Sin movimientos en este periodo.</td></tr>'}
          <tr class="row-total">
            <td>Total ${titulo}</td>
            <td>${formatoMoneda(sumaPromedios)}</td>
            <td>${formatoMoneda(totalMesGlobal)}</td>
            <td>${varTotalTxt}</td>
          </tr>
        </tbody>
      </table>
    `;
  }

  const ing = agruparPeriodo(1, periodo);
  const egr = agruparPeriodo(2, periodo);
  const ahorrado = Math.max(0, ing.total - egr.total);
  const pctGastado = ing.total > 0 ? ((egr.total / ing.total) * 100).toFixed(2) : "0.00";
  const pctAhorrado = ing.total > 0 ? ((ahorrado / ing.total) * 100).toFixed(2) : "0.00";

  const resumenAhorro = `
    <h4 class="sub-heading">Resumen de Ahorro (${periodo})</h4>
    <table class="data-table">
      <thead><tr><th>Concepto</th><th>Monto</th><th>Porcentaje sobre Ingresos</th></tr></thead>
      <tbody>
        <tr><td>Total Ingresos</td><td>${formatoMoneda(ing.total)}</td><td>100.00%</td></tr>
        <tr><td>Total Egresos</td><td>${formatoMoneda(egr.total)}</td><td>${pctGastado}%</td></tr>
        <tr class="row-total"><td>Ahorrado Neto</td><td>${formatoMoneda(ahorrado)}</td><td>${pctAhorrado}%</td></tr>
      </tbody>
    </table>
  `;

  cont.innerHTML =
    resumenAhorro +
    construirBloqueIndicadores("Ingresos", 1) +
    construirBloqueIndicadores("Egresos", 2);
}

// ==========================================
// GRÁFICAS Y PRESUPUESTOS
// ==========================================
function renderGraficas() {
  if (typeof Chart === "undefined") return;
  const periodo = filtroMes && filtroMes.value ? filtroMes.value : "2026-12";
  const ing = agruparPeriodo(1, periodo);
  const egr = agruparPeriodo(2, periodo);
  const ahorro = Math.max(0, ing.total - egr.total);

  const canvasIng = document.getElementById("grafica-ingresos");
  const canvasEgr = document.getElementById("grafica-egresos");
  const canvasAho = document.getElementById("grafica-ahorro");

  if (canvasIng) {
    if (gIngresos) gIngresos.destroy();
    gIngresos = new Chart(canvasIng, {
      type: "bar",
      data: {
        labels: ing.labels.length ? ing.labels : ["Sin ingresos"],
        datasets: [
          {
            label: "Ingresos ($)",
            data: ing.valores.length ? ing.valores : [0],
            backgroundColor: "#0b6efd"
          }
        ]
      },
      options: { plugins: { legend: { display: false } } }
    });
  }

  if (canvasEgr) {
    if (gEgresos) gEgresos.destroy();
    gEgresos = new Chart(canvasEgr, {
      type: "bar",
      data: {
        labels: egr.labels.length ? egr.labels : ["Sin egresos"],
        datasets: [
          {
            label: "Egresos ($)",
            data: egr.valores.length ? egr.valores : [0],
            backgroundColor: "#f59e0b"
          }
        ]
      },
      options: { plugins: { legend: { display: false } } }
    });
  }

  if (canvasAho) {
    if (gAhorro) gAhorro.destroy();
    gAhorro = new Chart(canvasAho, {
      type: "doughnut",
      data: {
        labels: ["Ahorrado", "Gastado"],
        datasets: [
          {
            data: [ahorro, egr.total],
            backgroundColor: ["#0f766e", "#dc2626"]
          }
        ]
      }
    });
  }
}

function renderPresupuesto() {
  const cont = document.getElementById("estado-presupuesto");
  if (!cont) return;

  if (!db.presupuestos.length) {
    cont.innerHTML = "<p class='hint'>Aún no has registrado presupuestos mensuales.</p>";
    return;
  }

  cont.innerHTML = db.presupuestos
    .map((p) => {
      const mesStr = p.anio + "-" + String(p.mes).padStart(2, "0");
      const gastado = agruparPeriodo(2, mesStr).total;
      const pctNum = p.tope > 0 ? (gastado / p.tope) * 100 : 0;
      const alerta = evaluarNivelAlerta(pctNum, p.preventiva, p.critica);

      const desgloses = db.presupuestosCategorias.filter(
        (pc) => pc.idPresupuesto === p.idPresupuesto
      );

      let htmlDesglose = "";
      if (desgloses.length) {
        htmlDesglose =
          '<table class="data-table" style="margin-top:0.5rem;"><thead><tr><th>Categoría</th><th>Asignado</th><th>Gastado</th><th>%</th><th>Estado</th></tr></thead><tbody>';
        desgloses.forEach((d) => {
          const cat = db.categorias.find((c) => c.idCategoria === d.idCategoria);
          const nombreCat = cat ? cat.nombreCategoria : "Categoría #" + d.idCategoria;
          const gastadoCat = db.transacciones
            .filter((t) => t.idCategoria === d.idCategoria && t.fecha && t.fecha.startsWith(mesStr))
            .reduce((acc, t) => acc + t.monto, 0);
          const pctCat = d.montoAsignado > 0 ? (gastadoCat / d.montoAsignado) * 100 : 0;
          const alertaCat = evaluarNivelAlerta(pctCat, p.preventiva, p.critica);

          htmlDesglose += `
            <tr>
              <td>${nombreCat}</td>
              <td>${formatoMoneda(d.montoAsignado)}</td>
              <td>${formatoMoneda(gastadoCat)}</td>
              <td>${pctCat.toFixed(1)}%</td>
              <td style="font-weight:700; color:${alertaCat.color};">${alertaCat.etiqueta}</td>
            </tr>
          `;
        });
        htmlDesglose += "</tbody></table>";
      }

      return `
        <div style="margin-bottom:1rem; padding:0.75rem; border-left:4px solid ${alerta.color}; background:#f8fafc; border-radius:6px;">
          <p>
            <strong>Periodo ${mesStr} — Estado: <span style="color:${alerta.color};">${alerta.etiqueta}</span></strong><br>
            Gastado: ${formatoMoneda(gastado)} de ${formatoMoneda(p.tope)} (${pctNum.toFixed(1)}%) —
            Preventiva: ${p.preventiva}% | Crítica: ${p.critica}%
          </p>
          ${htmlDesglose}
        </div>
      `;
    })
    .join("");
}

function renderTodo() {
  poblarSelects();
  renderTablaMensual(1, "#sec-ingresos .table-wrap");
  renderTablaMensual(2, "#sec-egresos .table-wrap");
  renderSaldosAlmacenes();
  renderPresupuesto();
  renderGraficas();
  renderIndicadores();
}

// Arranque inicial
if (db.usuario) {
  mostrarApp(db.usuario);
} else {
  mostrarLogin();
}