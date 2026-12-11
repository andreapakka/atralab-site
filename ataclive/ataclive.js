(() => {
  "use strict";
  const C = window.ATACLIVE_CONFIG;
  const $ = id => document.getElementById(id);
  const access = $("atac-access"), panel = $("atac-admin"), start = $("atac-start");
  const fileInput = $("atac-file"), work = $("atac-work"), progress = $("atac-progress");
  const status = $("atac-status"), details = $("atac-details"), last = $("atac-last");
  const projectRef = new URL(C.supabaseUrl).hostname.split(".")[0];
  const fmt = n => n.toLocaleString("it-IT");
  let publicKey = "", busy = false;

  function isPublicKey(key) {
    if (typeof key !== "string") return false;
    if (/^sb_publishable_[A-Za-z0-9_-]+$/.test(key)) return true;
    try {
      const payload = JSON.parse(atob(key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      return payload.role === "anon" && payload.ref === projectRef;
    } catch { return false; }
  }
  async function resolvePublicKey() {
    if (C.supabasePublicKey) {
      if (!isPublicKey(C.supabasePublicKey)) throw new Error("Chiave pubblica Supabase non valida in config.js.");
      return C.supabasePublicKey;
    }
    for (const path of C.publicKeySources) {
      try {
        const response = await fetch(path, { cache: "no-store" });
        if (!response.ok) continue;
        const source = await response.text();
        const keys = source.match(/sb_publishable_[A-Za-z0-9_-]+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g) || [];
        const key = keys.find(isPublicKey);
        if (key) return key;
      } catch { /* Prova il successivo script condiviso. */ }
    }
    throw new Error("Chiave pubblica Supabase non trovata. Verificare config.js.");
  }
  async function token() {
    if (typeof window.getAtralabSupabaseSession !== "function") throw new Error("Funzione di sessione ATRALAB non disponibile.");
    const result = await window.getAtralabSupabaseSession();
    const session = result?.data?.session ?? result?.session ?? result;
    if (!session?.access_token) throw new Error("Sessione OTP non disponibile. Accedi nuovamente ad ATRALAB.");
    return session.access_token;
  }
  async function request(path, { method = "GET", body, prefer, accessToken } = {}) {
    const headers = { apikey: publicKey, Authorization: `Bearer ${accessToken || await token()}` };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (prefer) headers.Prefer = prefer;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), C.requestTimeoutMs);
    try {
      const response = await fetch(`${C.supabaseUrl}/rest/v1/${path}`, {
        method, headers, body: body === undefined ? undefined : JSON.stringify(body),
        cache: "no-store", signal: controller.signal
      });
      const raw = await response.text();
      let data = null;
      if (raw) { try { data = JSON.parse(raw); } catch { data = raw; } }
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${data?.message || data?.error || raw || response.statusText}`);
      return { data, range: response.headers.get("content-range") };
    } finally { clearTimeout(timeout); }
  }
  async function isAdmin(accessToken) {
    return (await request("rpc/atac_is_admin", { method: "POST", body: {}, accessToken })).data === true;
  }
  async function refreshLast() {
    const { data } = await request("atac_config?key=eq.last_import&select=value");
    if (!Array.isArray(data) || data.length !== 1) throw new Error("Configurazione last_import non trovata.");
    const value = data[0].value;
    if (!value) last.textContent = "Mai effettuata";
    else {
      const date = new Date(value);
      last.textContent = Number.isNaN(date.getTime()) ? value : date.toLocaleString("it-IT", { timeZone: "Europe/Rome" });
    }
  }
  function show(message, value, error = false) {
    work.hidden = false;
    status.textContent = message;
    status.dataset.state = error ? "error" : "normal";
    progress.value = value;
  }
  // Consente al browser di ridisegnare l'avanzamento prima di elaborazioni pesanti.
  const paint = () => new Promise(resolve => setTimeout(resolve, 30));

  // Parser CSV del test GTFS, con controllo aggiuntivo delle virgolette.
  function* readCSV(text) {
    let row = [], field = "", quoted = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '"') {
        if (quoted && text[i + 1] === '"') { field += '"'; i++; }
        else quoted = !quoted;
      } else if (c === "," && !quoted) { row.push(field); field = ""; }
      else if (c === "\n" && !quoted) { row.push(field.replace(/\r$/, "")); yield row; row = []; field = ""; }
      else field += c;
    }
    if (quoted) throw new Error("CSV non valido: virgolette non chiuse.");
    if (row.length || field) { row.push(field.replace(/\r$/, "")); yield row; }
  }
  async function readTable(zip, filename, required, callback) {
    const entry = zip.file(filename);
    if (!entry) throw new Error(`File mancante nello ZIP: ${filename}`);
    const text = await entry.async("string");
    const rows = readCSV(text.replace(/^\uFEFF/, ""));
    const header = rows.next().value;
    if (!header) throw new Error(`${filename}: intestazione mancante.`);
    const columns = Object.fromEntries(header.map((name, i) => [name, i]));
    for (const name of required) if (!(name in columns)) throw new Error(`${filename}: colonna mancante ${name}.`);
    let line = 1;
    for (const row of rows) {
      line++;
      if (row.length === 1 && !row[0].trim()) continue;
      if (row.length !== header.length) throw new Error(`${filename}: numero di colonne non valido al record ${line}.`);
      callback(row, columns);
    }
  }
  function requiredText(value, label) {
    if (typeof value !== "string" || !value.trim() || value.includes("\0")) throw new Error(`Valore non valido: ${label}.`);
    return value;
  }
  function number(value, label, min, max, integer = false) {
    const n = Number(requiredText(value, label));
    if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) throw new Error(`Valore non valido: ${label}.`);
    return n;
  }
  function unique(set, value, label) {
    if (set.has(value)) throw new Error(`${label} duplicato: ${value}`);
    set.add(value);
  }
  async function extract(file) {
    if (!window.JSZip) throw new Error("JSZip non disponibile.");
    show("Apertura archivio ZIP…", 1); await paint();
    const zip = await window.JSZip.loadAsync(file);
    const routes = [], stops = [], trips = [], routeStops = [];
    const routeIds = new Set(), stopIds = new Set(), tripMap = new Map(), associations = new Set();
    show("Estrazione linee…", 3); await paint();
    await readTable(zip, "routes.txt", ["route_id", "route_short_name", "route_long_name", "route_type"], (r, c) => {
      const route_id = requiredText(r[c.route_id], "route_id");
      unique(routeIds, route_id, "route_id");
      routes.push({ route_id, route_short_name: r[c.route_short_name], route_long_name: r[c.route_long_name], route_type: number(r[c.route_type], "route_type", 0, 2147483647, true) });
    });
    show("Estrazione fermate…", 5); await paint();
    await readTable(zip, "stops.txt", ["stop_id", "stop_name", "stop_lat", "stop_lon"], (r, c) => {
      const stop_id = requiredText(r[c.stop_id], "stop_id");
      unique(stopIds, stop_id, "stop_id");
      stops.push({ stop_id, stop_name: r[c.stop_name], stop_lat: number(r[c.stop_lat], "stop_lat", -90, 90), stop_lon: number(r[c.stop_lon], "stop_lon", -180, 180) });
    });
    show("Estrazione corse e destinazioni…", 8); await paint();
    await readTable(zip, "trips.txt", ["trip_id", "route_id", "direction_id", "trip_headsign"], (r, c) => {
      const trip_id = requiredText(r[c.trip_id], "trip_id"), route_id = r[c.route_id];
      if (!routeIds.has(route_id)) throw new Error(`Linea inesistente nella corsa ${trip_id}.`);
      if (tripMap.has(trip_id)) throw new Error(`trip_id duplicato: ${trip_id}`);
      const trip = { trip_id, route_id, direction_id: ["0", "1"].includes(r[c.direction_id]) ? Number(r[c.direction_id]) : null, headsign: r[c.trip_headsign] };
      trips.push(trip); tripMap.set(trip_id, trip);
    });
    show("Estrazione associazioni linee-fermate…", 12); await paint();
    let skipped = 0;
    await readTable(zip, "stop_times.txt", ["trip_id", "stop_id"], (r, c) => {
      const trip = tripMap.get(r[c.trip_id]), stop_id = r[c.stop_id];
      if (!trip || !stop_id || trip.direction_id === null) { skipped++; return; }
      if (!stopIds.has(stop_id)) throw new Error(`Fermata inesistente: ${stop_id}`);
      const key = JSON.stringify([trip.route_id, trip.direction_id, stop_id]);
      if (associations.has(key)) return;
      associations.add(key);
      routeStops.push({ route_id: trip.route_id, direction_id: trip.direction_id, stop_id });
    });
    const tables = { atac_routes: routes, atac_stops: stops, atac_trips: trips, atac_route_stops: routeStops };
    for (const [name, data] of Object.entries(tables)) if (!data.length) throw new Error(`Dataset vuoto: ${name}.`);
    return { tables, skipped };
  }
  async function count(name) {
    const { range } = await request(`${name}?select=*&limit=1`, { method: "HEAD", prefer: "count=exact" });
    const match = range?.match(/\/(\d+)$/);
    if (!match) throw new Error(`Conteggio non disponibile: ${name}.`);
    return Number(match[1]);
  }
  const keys = { atac_route_stops: "route_id", atac_trips: "trip_id", atac_stops: "stop_id", atac_routes: "route_id" };
  async function clearTables() {
    for (const [name, key] of Object.entries(keys)) {
      show(`Svuotamento ${name}…`, 20);
      await request(`${name}?${key}=not.is.null`, { method: "DELETE", prefer: "return=minimal" });
      if (await count(name) !== 0) throw new Error(`Svuotamento incompleto: ${name}.`);
    }
  }
  async function writeTables(tables) {
    const total = Object.values(tables).reduce((sum, rows) => sum + rows.length, 0);
    let done = 0;
    for (const [name, rows] of Object.entries(tables)) {
      for (let offset = 0; offset < rows.length; offset += C.batchSize) {
        const batch = rows.slice(offset, offset + C.batchSize);
        show(`Importazione ${name}: ${fmt(offset)} / ${fmt(rows.length)}…`, 20 + 75 * done / total);
        await request(name, { method: "POST", body: batch, prefer: "return=minimal" });
        done += batch.length;
      }
    }
    show("Verifica conteggi nel database…", 96);
    for (const [name, rows] of Object.entries(tables)) {
      const actual = await count(name);
      if (actual !== rows.length) throw new Error(`${name}: attesi ${rows.length}, trovati ${actual}.`);
    }
    const { data } = await request("atac_config?key=eq.last_import", {
      method: "PATCH", body: { value: new Date().toISOString() }, prefer: "return=representation"
    });
    if (!Array.isArray(data) || data.length !== 1) throw new Error("Data di ultima importazione non aggiornata.");
    last.textContent = new Date(data[0].value).toLocaleString("it-IT", { timeZone: "Europe/Rome" });
  }
  function protectPage(event) { event.preventDefault(); event.returnValue = ""; }
  async function importFile(file) {
    if (busy) return;
    busy = true; start.disabled = true; details.hidden = true;
    let writing = false;
    window.addEventListener("beforeunload", protectPage);
    try {
      if (!/\.zip$/i.test(file.name)) throw new Error("Seleziona un file ZIP GTFS.");
      if (!Number.isInteger(C.batchSize) || C.batchSize < 1) throw new Error("Dimensione blocchi non valida.");
      if (!await isAdmin()) throw new Error("Importazione riservata agli admin.");
      const { tables, skipped } = await extract(file);
      const lines = Object.entries(tables).map(([name, rows]) => `${name}: ${fmt(rows.length)} record`);
      details.textContent = [...lines, `Righe stop_times non associabili: ${fmt(skipped)}`].join("\n");
      details.hidden = false;
      show("Estrazione completata. Conferma la sostituzione dei dati.", 18); await paint();
      if (!window.confirm("Sostituire tutti i dati GTFS esistenti con quelli appena estratti? In caso di errore durante la scrittura, i dati potrebbero restare incompleti.")) {
        show("Importazione annullata. Database non modificato.", 0); return;
      }
      if (!await isAdmin()) throw new Error("Autorizzazione admin non disponibile.");
      writing = true;
      await clearTables();
      await writeTables(tables);
      show("Importazione completata con successo.", 100);
    } catch (error) {
      show(`${error.message || error}${writing ? " — Attenzione: il database potrebbe essere incompleto. Ripeti l'importazione." : " — Dati esistenti non modificati."}`, progress.value, true);
    } finally {
      window.removeEventListener("beforeunload", protectPage);
      busy = false; start.disabled = false; fileInput.value = "";
    }
  }
  start.addEventListener("click", () => { if (!busy) fileInput.click(); });
  fileInput.addEventListener("change", () => { const file = fileInput.files[0]; if (file) void importFile(file); });
  async function init() {
    try {
      const accessToken = await token();
      publicKey = await resolvePublicKey();
      if (!await isAdmin(accessToken)) { access.hidden = true; return; }
      panel.hidden = false; access.hidden = true;
      await refreshLast();
      start.disabled = false;
    } catch (error) {
      access.hidden = false;
      access.textContent = `Impossibile inizializzare ATAC Live: ${error.message || error}`;
      access.dataset.state = "error";
    }
  }
  void init();
})();
