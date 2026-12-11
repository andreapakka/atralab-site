(() => {
  "use strict";
  const C = window.ATACLIVE_CONFIG;
  const $ = id => document.getElementById(id);
  const access = $("atac-access"), panel = $("atac-admin"), start = $("atac-start");
  const fileInput = $("atac-file"), work = $("atac-work"), progress = $("atac-progress");
  const status = $("atac-status"), details = $("atac-details"), last = $("atac-last");
  const fmt = n => n.toLocaleString("it-IT");
  let busy = false;

  function session() {
    const s = window.getAtralabSupabaseSession?.();
    if (!s?.access_token) throw new Error("Sessione OTP non disponibile. Accedi nuovamente ad ATRALAB.");
    return s;
  }
  async function renewToken(previousToken) {
    const s = session();
    // Il controllo accessi condiviso potrebbe avere già rinnovato la sessione.
    if (s.access_token !== previousToken) return s.access_token;
    if (!s.refresh_token || typeof window.refreshAtralabSupabaseSession !== "function" ||
        !await window.refreshAtralabSupabaseSession(s.refresh_token)) {
      throw new Error("Sessione OTP scaduta. Accedi nuovamente ad ATRALAB.");
    }
    return session().access_token;
  }
  async function request(path, { method = "GET", body, prefer } = {}) {
    let accessToken = session().access_token;
    const payload = body === undefined ? undefined : JSON.stringify(body);
    // Un solo nuovo tentativo dopo un rifiuto HTTP 401; mai dopo timeout o errori di rete.
    for (let attempt = 0; attempt < 2; attempt++) {
      const headers = { apikey: C.supabasePublicKey, Authorization: `Bearer ${accessToken}` };
      if (body !== undefined) headers["Content-Type"] = "application/json";
      if (prefer) headers.Prefer = prefer;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), C.requestTimeoutMs);
      let unauthorized = false;
      try {
        const response = await fetch(`${C.supabaseUrl}/rest/v1/${path}`, {
          method, headers, body: payload, cache: "no-store", signal: controller.signal
        });
        const raw = await response.text();
        let data = null;
        if (raw) { try { data = JSON.parse(raw); } catch { data = raw; } }
        if (response.status === 401 && attempt === 0) unauthorized = true;
        else {
          if (!response.ok) throw new Error(`HTTP ${response.status}: ${data?.message || data?.error || raw || response.statusText}`);
          return { data, range: response.headers.get("content-range") };
        }
      } finally { clearTimeout(timeout); }
      if (unauthorized) accessToken = await renewToken(accessToken);
    }
  }
  async function isAdmin() {
    return (await request("rpc/atac_is_admin", { method: "POST", body: {} })).data === true;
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
    const routesById = new Map();
    const routeIds = new Set(), stopIds = new Set(), tripMap = new Map(), associations = new Set();
    show("Estrazione linee…", 3); await paint();
    await readTable(zip, "routes.txt", ["route_id", "route_short_name", "route_long_name", "route_type"], (r, c) => {
      const route_id = requiredText(r[c.route_id], "route_id");
      const route = { route_id, route_short_name: r[c.route_short_name], route_long_name: r[c.route_long_name], route_type: number(r[c.route_type], "route_type", 0, 2147483647, true) };
      const previous = routesById.get(route_id);
      if (previous) {
        // Mantiene la prima occorrenza solo se numero e tipo coincidono.
        if (previous.route_short_name !== route.route_short_name || previous.route_type !== route.route_type) {
          throw new Error(`route_id duplicato incompatibile: ${route_id}`);
        }
        return;
      }
      routesById.set(route_id, route);
      routeIds.add(route_id);
      routes.push(route);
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
      void loadCatalog();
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
      if (!await isAdmin()) { access.hidden = true; return; }
      panel.hidden = false; access.hidden = true;
      await refreshLast();
      start.disabled = false;
    } catch (error) {
      access.hidden = false;
      access.textContent = `Impossibile inizializzare ATAC Live: ${error.message || error}`;
      access.dataset.state = "error";
    }
  }
  // V2: mappa e dati statici. Nessun polling GPS in questa versione.
  const lineInput = $("atac-line"), lineResults = $("atac-line-results");
  const lineStatus = $("atac-line-status"), selectedBox = $("atac-selected");
  const mapStatus = $("atac-map-status"), placeResults = $("atac-places");
  let map, referenceMarker, stopLayer, catalog = [], selected = new Map();
  let stopCache = new Map(), catalogGeneration = 0, renderGeneration = 0;
  let lastSearch = 0, locating = false, searching = false;
  const searchCache = new Map();
  const label = route => route.route_short_name || route.route_id;
  const inFilter = value => `eq.${value}`;
  function mapMessage(message, error = false) {
    mapStatus.hidden = !message;
    mapStatus.textContent = message;
    mapStatus.dataset.state = error ? "error" : "normal";
  }
  function reference(lat, lon, name, center = true) {
    if (!map || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return;
    if (referenceMarker) referenceMarker.setLatLng([lat, lon]);
    else referenceMarker = L.circleMarker([lat, lon], { radius: 8, color: "#fff", weight: 3, fillColor: "#222", fillOpacity: 1, interactive: false }).addTo(map);
    $("atac-reference").textContent = `Riferimento: ${name}`;
    if (center) map.setView([lat, lon], Math.max(map.getZoom(), C.referenceZoom));
  }
  function initMap() {
    if (!window.L) { mapMessage("Mappa non disponibile. Ricarica la pagina.", true); return; }
    map = L.map("atac-map").setView(C.mapCenter, C.mapZoom);
    L.tileLayer(C.tileUrl, { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
    stopLayer = L.layerGroup().addTo(map);
    map.on("click", event => reference(event.latlng.lat, event.latlng.lng, "Punto selezionato", false));
    if (window.ResizeObserver) new ResizeObserver(() => map.invalidateSize({pan:false})).observe($("atac-map"));
  }
  async function searchPlace(event) {
    event.preventDefault();
    const query = $("atac-place").value.trim();
    if (!query || !map || searching) return;
    searching = true; $("atac-search").disabled = true;
    placeResults.hidden = true; placeResults.replaceChildren();
    mapMessage("Ricerca luogo…");
    try {
      let places = searchCache.get(query.toLowerCase());
      if (!places) {
        await new Promise(resolve => setTimeout(resolve, Math.max(0, 1100 - (Date.now() - lastSearch))));
        lastSearch = Date.now();
        const params = new URLSearchParams({ format: "jsonv2", q: query, limit: "5", addressdetails: "1", dedupe: "1", "accept-language": "it", countrycodes: "it", viewbox: "12.2,42.1,12.85,41.65" });
        const res = await fetch(`${C.nominatimUrl}?${params}`, { headers: { Accept: "application/json" }, referrerPolicy: "strict-origin-when-cross-origin" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        places = await res.json();
        if (!Array.isArray(places)) throw new Error("Risposta non valida");
        searchCache.set(query.toLowerCase(), places);
      }
      if (!places.length) { mapMessage("Nessun luogo trovato. Prova ad aggiungere Roma."); return; }
      const choose = place => { reference(Number(place.lat), Number(place.lon), place.display_name); placeResults.hidden = true; mapMessage(""); };
      if (places.length === 1) choose(places[0]);
      else {
        for (const place of places) {
          const button = document.createElement("button"); button.type = "button"; button.textContent = place.display_name;
          button.addEventListener("click", () => choose(place)); placeResults.append(button);
        }
        placeResults.hidden = false; mapMessage("Scegli il luogo corretto.");
      }
    } catch (error) { mapMessage(`Ricerca non riuscita: ${error.message || error}`, true); }
    finally { searching = false; $("atac-search").disabled = false; }
  }
  function locate() {
    if (!map || locating) return;
    if (!navigator.geolocation) { mapMessage("Geolocalizzazione non disponibile.", true); return; }
    locating = true; $("atac-locate").disabled = true; mapMessage("Ricerca della posizione…");
    const finish = () => { locating = false; $("atac-locate").disabled = false; };
    navigator.geolocation.getCurrentPosition(position => {
      reference(position.coords.latitude, position.coords.longitude, "La tua posizione"); mapMessage(""); finish();
    }, error => { mapMessage(`Posizione non disponibile: ${error.message}`, true); finish(); }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
  }
  // Paginazione PostgREST esplicita, ordinamento stabile e nessun caricamento delle corse.
  async function readAll(table, params) {
    const rows = [];
    for (let offset = 0;;) {
      const query = new URLSearchParams({ ...params, limit: String(C.readPageSize), offset: String(offset) });
      const { data } = await request(`${table}?${query}`);
      if (!Array.isArray(data)) throw new Error(`Risposta non valida: ${table}`);
      rows.push(...data);
      if (!data.length || data.length < C.readPageSize) return rows;
      offset += data.length;
    }
  }
  function restoreSelection() {
    try {
      const saved = JSON.parse(localStorage.getItem(C.storageKey) || "[]");
      if (Array.isArray(saved)) for (const item of saved) {
        if (typeof item?.id === "string" && C.palette.includes(item.color)) selected.set(item.id, item.color);
      }
    } catch { /* Preferenze non disponibili: sessione corrente. */ }
  }
  function saveSelection() {
    try { localStorage.setItem(C.storageKey, JSON.stringify([...selected].map(([id,color]) => ({id,color})))); } catch { /* Nessuna persistenza disponibile. */ }
  }
  function pickColor() {
    const used = new Set(selected.values());
    const unused = C.palette.filter(color => !used.has(color));
    const options = unused.length ? unused : C.palette;
    return options[Math.floor(Math.random() * options.length)];
  }
  function renderChips() {
    selectedBox.replaceChildren();
    for (const [id,color] of selected) {
      const route = catalog.find(r => r.route_id === id);
      if (!route) continue;
      const button = document.createElement("button"); button.type = "button"; button.style.backgroundColor = color;
      button.textContent = `${label(route)} ×`; button.setAttribute("aria-label", `Rimuovi linea ${label(route)}`);
      button.addEventListener("click", () => { selected.delete(id); saveSelection(); renderChips(); renderResults(); void renderStops(); });
      selectedBox.append(button);
    }
  }
  function renderResults() {
    const query = lineInput.value.trim().toLowerCase();
    lineResults.replaceChildren(); lineResults.hidden = true;
    if (!query) return;
    const matches = catalog.filter(route => !selected.has(route.route_id) && label(route).toLowerCase().includes(query));
    matches.sort((a,b) => Number(!label(a).toLowerCase().startsWith(query)) - Number(!label(b).toLowerCase().startsWith(query)));
    for (const route of matches.slice(0,30)) {
      const button = document.createElement("button"); button.type = "button";
      button.textContent = label(route) + (route.route_long_name && route.route_long_name !== "_ - _" ? ` – ${route.route_long_name}` : "");
      button.addEventListener("click", () => {
        if (!selected.has(route.route_id)) selected.set(route.route_id, pickColor());
        saveSelection(); lineInput.value = ""; renderResults(); renderChips(); void renderStops();
      });
      lineResults.append(button);
    }
    if (!matches.length) { const text = document.createElement("p"); text.textContent = "Nessuna altra linea trovata."; lineResults.append(text); }
    lineResults.hidden = false;
  }
  function loadStops(id) {
    if (!stopCache.has(id)) {
      const cache = stopCache;
      const promise = readAll("atac_route_stops", { select: "stop_id,atac_stops(stop_id,stop_name,stop_lat,stop_lon)", route_id: inFilter(id), order: "direction_id.asc,stop_id.asc" }).then(rows => {
        const stops = new Map();
        for (const row of rows) {
          const stop = row.atac_stops;
          if (stop && Number.isFinite(stop.stop_lat) && Number.isFinite(stop.stop_lon)) stops.set(stop.stop_id, stop);
        }
        return [...stops.values()];
      }).catch(error => { cache.delete(id); throw error; });
      cache.set(id,promise);
    }
    return stopCache.get(id);
  }
  async function renderStops() {
    const generation = ++renderGeneration;
    if (!stopLayer) return;
    const entries = [...selected];
    // Rimuove subito le linee deselezionate; ricostruisce solo i marker statici.
    stopLayer.clearLayers();
    if (!entries.length) { lineStatus.textContent = `${fmt(catalog.length)} linee disponibili. Seleziona una linea.`; return; }
    lineStatus.textContent = "Caricamento fermate…";
    const results = await Promise.allSettled(entries.map(([id]) => loadStops(id)));
    if (generation !== renderGeneration) return;
    const stops = new Map(); let errors = 0;
    results.forEach((result,i) => {
      if (result.status !== "fulfilled") { errors++; return; }
      const [id,color] = entries[i];
      for (const stop of result.value) {
        if (!stops.has(stop.stop_id)) stops.set(stop.stop_id, { stop, lines: [] });
        stops.get(stop.stop_id).lines.push({ name: label(catalog.find(r => r.route_id === id)), color });
      }
    });
    for (const {stop,lines} of stops.values()) {
      const marker = L.circleMarker([stop.stop_lat,stop.stop_lon], { radius: 4, color: lines.length > 1 ? "#333" : lines[0].color, weight: 1.5, fillColor: lines[0].color, fillOpacity: 0.9 });
      const popup = document.createElement("div");
      const title = document.createElement("strong"); title.textContent = stop.stop_name; popup.append(title);
      const info = document.createElement("div"); info.textContent = `Linee: ${lines.map(l => l.name).join(", ")}`; popup.append(info);
      marker.bindPopup(popup).addTo(stopLayer);
    }
    lineStatus.textContent = `${fmt(stops.size)} fermate · ${entries.length} linee selezionate${errors ? ` · ${errors} non caricate. Riprova rimuovendo e aggiungendo la linea.` : ""}`;
  }
  async function loadCatalog() {
    const generation = ++catalogGeneration;
    ++renderGeneration; lineInput.disabled = true;
    lineStatus.textContent = "Caricamento linee…";
    try {
      const routes = await readAll("atac_routes", { select: "route_id,route_short_name,route_long_name,route_type", order: "route_id.asc" });
      if (generation !== catalogGeneration) return;
      catalog = routes.sort((a,b) => label(a).localeCompare(label(b),"it",{numeric:true}));
      stopCache = new Map();
      for (const id of selected.keys()) if (!catalog.some(r => r.route_id === id)) selected.delete(id);
      saveSelection(); renderChips(); lineInput.disabled = false; renderResults();
      await renderStops();
    } catch (error) { if (generation === catalogGeneration) lineStatus.textContent = `Caricamento linee non riuscito: ${error.message || error}. Ricarica la pagina.`; }
  }
  $("atac-place-form").addEventListener("submit", searchPlace);
  $("atac-locate").addEventListener("click", locate);
  lineInput.addEventListener("input", renderResults);
  restoreSelection();
  try { initMap(); } catch (error) { mapMessage(`Mappa non disponibile: ${error.message || error}`, true); }
  // Prima verifica l'admin (e l'eventuale rinnovo OTP), poi carica il catalogo.
  void init().then(loadCatalog);
})();
