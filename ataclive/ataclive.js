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
  async function request(path, { method = "GET", body, prefer, edge = false } = {}) {
    let accessToken = session().access_token;
    const payload = body === undefined ? undefined : JSON.stringify(body);
    // Un solo nuovo tentativo dopo un rifiuto HTTP 401; mai dopo timeout o errori di rete.
    for (let attempt = 0; attempt < 2; attempt++) {
      const headers = { apikey: C.supabasePublicKey, Authorization: `Bearer ${accessToken}` };
      if (body !== undefined) headers["Content-Type"] = "application/json";
      if (prefer) headers.Prefer = prefer;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), edge ? C.gpsTimeoutMs : C.requestTimeoutMs);
      let unauthorized = false;
      try {
        const response = await fetch(`${C.supabaseUrl}/${edge ? "functions" : "rest"}/v1/${path}`, {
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
  // V3: mappa, dati statici e GPS reale.
  const lineInput = $("atac-line"), lineResults = $("atac-line-results");
  const lineStatus = $("atac-line-status"), selectedBox = $("atac-selected");
  const mapStatus = $("atac-map-status"), placeResults = $("atac-places");
  let map, referenceMarker, stopLayer, vehicleLayer, catalog = [], selected = new Map();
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
    else referenceMarker = L.marker([lat, lon], { icon: L.divIcon({className:"atac-ref-icon", html:"<div class=\"atac-target\"></div>", iconSize:[40,40], iconAnchor:[20,20]}), interactive:false, pane:"atacReference", zIndexOffset:2000 }).addTo(map);
    $("atac-reference").textContent = `Riferimento: ${name}`;
    if (center) map.setView([lat, lon], Math.max(map.getZoom(), C.referenceZoom));
  }
  function initMap() {
    if (!window.L) { mapMessage("Mappa non disponibile. Ricarica la pagina.", true); return; }
    map = L.map("atac-map").setView(C.mapCenter, C.mapZoom);
    L.tileLayer(C.tileUrl, { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map);
    map.createPane("atacStops"); map.getPane("atacStops").style.zIndex = 610;
    map.createPane("atacVehicles"); map.getPane("atacVehicles").style.zIndex = 620;
    map.createPane("atacReference"); map.getPane("atacReference").style.zIndex = 630;
    stopLayer = L.layerGroup().addTo(map);
    vehicleLayer = L.layerGroup().addTo(map);
    map.on("click", event => reference(event.latlng.lat, event.latlng.lng, "Punto selezionato", false));
    if (window.ResizeObserver) new ResizeObserver(() => map.invalidateSize({pan:true, animate:false})).observe($("atac-map"));
    initMapExpansion();
  }
  // V3.1: sposta la stessa mappa nel dialog, senza ricreare layer o polling.
  function initMapExpansion() {
    const home = $("atac-map-home"), view = $("atac-map-view");
    const dialog = $("atac-map-dialog"), button = $("atac-expand");
    let expanded = false, nativeModal = false, scrollX = 0, scrollY = 0;
    let oldTop = "", oldLeft = "", oldHomeHeight = "", inertElements = [];
    let resizeToken = 0;
    function resizeMap(center, zoom) {
      const token = ++resizeToken;
      requestAnimationFrame(() => {
        if (token !== resizeToken) return;
        map.invalidateSize({pan:true, animate:false});
        map.setView(center, zoom, {animate:false});
      });
    }
    function setButton(open) {
      const text = open ? "Riduci mappa" : "Espandi mappa";
      button.setAttribute("aria-pressed", String(open));
      button.setAttribute("aria-label", text);
      button.title = text;
    }
    function enter() {
      if (expanded) return;
      const center = map.getCenter(), zoom = map.getZoom();
      scrollX = window.scrollX; scrollY = window.scrollY;
      oldTop = document.body.style.top; oldLeft = document.body.style.left;
      oldHomeHeight = home.style.minHeight;
      home.style.minHeight = `${home.getBoundingClientRect().height}px`;
      document.body.style.top = `${-scrollY}px`;
      document.body.style.left = `${-scrollX}px`;
      document.documentElement.classList.add("atac-map-lock");
      document.body.classList.add("atac-map-lock");
      dialog.appendChild(view);
      expanded = true; setButton(true);
      try {
        if (typeof dialog.showModal === "function") { dialog.showModal(); nativeModal = true; }
        else throw new Error("Dialog modale non disponibile");
      } catch (_) {
        nativeModal = false;
        dialog.setAttribute("open", "");
        dialog.setAttribute("aria-modal", "true");
        // Fallback: esclude i fratelli del dialog dalla navigazione da tastiera/tocco.
        inertElements = [...document.body.children].filter(el => el !== dialog && !el.inert && !["SCRIPT","STYLE"].includes(el.tagName));
        for (const el of inertElements) el.inert = true;
      }
      resizeMap(center, zoom);
      button.focus({preventScroll:true});
    }
    function exit() {
      if (!expanded) return;
      const center = map.getCenter(), zoom = map.getZoom();
      expanded = false; setButton(false);
      if (nativeModal && dialog.open) dialog.close();
      else dialog.removeAttribute("open");
      dialog.removeAttribute("aria-modal"); nativeModal = false;
      for (const el of inertElements) el.inert = false;
      inertElements = [];
      home.appendChild(view);
      home.style.minHeight = oldHomeHeight;
      document.body.style.top = oldTop; document.body.style.left = oldLeft;
      document.documentElement.classList.remove("atac-map-lock");
      document.body.classList.remove("atac-map-lock");
      window.scrollTo(scrollX, scrollY);
      resizeMap(center, zoom);
      button.focus({preventScroll:true});
    }
    button.disabled = false;
    button.addEventListener("click", () => expanded ? exit() : enter());
    dialog.addEventListener("cancel", event => { event.preventDefault(); exit(); });
    dialog.addEventListener("close", () => { if (!dialog.open) exit(); });
    document.addEventListener("keydown", event => {
      if (expanded && event.key === "Escape") { event.preventDefault(); exit(); }
    });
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
        const find = async (q, box) => {
          await new Promise(resolve => setTimeout(resolve, Math.max(0, 1100 - (Date.now() - lastSearch))));
          lastSearch = Date.now();
          const params = new URLSearchParams({format:"jsonv2", q, limit:"8", addressdetails:"1", dedupe:"1", "accept-language":"it", countrycodes:"it", viewbox:box, bounded:"1"});
          const res = await fetch(`${C.nominatimUrl}?${params}`, {headers:{Accept:"application/json"}, referrerPolicy:"strict-origin-when-cross-origin"});
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();
          if (!Array.isArray(data)) throw new Error("Risposta non valida");
          return data;
        };
        const isRome = p => [p.address?.city,p.address?.town,p.address?.municipality].some(v => /^(roma|rome)$/i.test(v || ""));
        // Una località esplicita dopo una virgola viene rispettata.
        const explicit = query.includes(",") && !/[, ](?:roma|rome)\s*$/i.test(query);
        const localQuery = /\b(?:roma|rome)\s*$/i.test(query) ? query : `${query}, Roma`;
        places = explicit ? await find(query,C.nearbyViewbox) : (await find(localQuery,C.romeViewbox)).filter(isRome);
        if (!places.length) places = await find(query,C.nearbyViewbox);
        if (!explicit) places.sort((a,b) => Number(isRome(b))-Number(isRome(a)));
        searchCache.set(query.toLowerCase(), places);
      }
      if (!places.length) { mapMessage("Nessun luogo trovato a Roma o nei dintorni. Prova un nome alternativo."); return; }
      const choose = place => { reference(Number(place.lat), Number(place.lon), place.display_name); placeResults.hidden = true; mapMessage(""); };
      if (places.length === 1 && (places[0].address?.city === "Roma" || places[0].address?.municipality === "Roma")) choose(places[0]);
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
      button.addEventListener("click", () => { selected.delete(id); saveSelection(); renderChips(); renderResults(); void renderStops(); selectionChanged(); });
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
        saveSelection(); lineInput.value = ""; renderResults(); renderChips(); void renderStops(); selectionChanged();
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
      const dot = document.createElement("span"); dot.className = "atac-stop-dot"; dot.style.backgroundColor = lines[0].color;
      if (lines.length > 1) dot.style.background = `conic-gradient(${lines.map((l,i) => `${l.color} ${i*100/lines.length}% ${(i+1)*100/lines.length}%`).join(",")})`;
      const marker = L.marker([stop.stop_lat,stop.stop_lon], {pane:"atacStops", bubblingMouseEvents:false, icon:L.divIcon({className:"atac-stop-icon", html:dot, iconSize:[30,30], iconAnchor:[15,15]})});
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
      stopCache = new Map(); headsignCache.clear();
      for (const id of selected.keys()) if (!catalog.some(r => r.route_id === id)) selected.delete(id);
      saveSelection(); renderChips(); lineInput.disabled = false; renderResults();
      selectionChanged();
      await renderStops();
    } catch (error) { if (generation === catalogGeneration) lineStatus.textContent = `Caricamento linee non riuscito: ${error.message || error}. Ricarica la pagina.`; }
  }
  // GPS: niente storico, niente interpolazione. Aggiornamento solo in primo piano.
  const gpsStatus = $("atac-gps-status"), headsignCache = new Map(), vehicleMarkers = new Map();
  let gpsGeneration = 0, gpsRunning = false, gpsPending = false, gpsTimer, lastFeed = null, gpsFailed = false;
  const validNumber = v => typeof v === "number" && Number.isFinite(v);
  const age = v => validNumber(v.timestamp) && v.timestamp > 0 ? Math.max(0,Math.floor(Date.now()/1000-v.timestamp)) : null;
  const ageText = v => age(v) === null ? "Età non disponibile" : `${age(v)} s fa`;
  const stale = v => gpsFailed || age(v) === null || age(v) > C.staleAfterSeconds;
  function updateGpsStatus() {
    if (!selected.size) { gpsStatus.textContent = "GPS: seleziona una linea."; return; }
    if (lastFeed === null) { gpsStatus.textContent = gpsFailed ? "GPS non disponibile. Nuovo tentativo al prossimo aggiornamento." : "GPS: caricamento…"; return; }
    const time = lastFeed > 0 ? new Date(lastFeed*1000).toLocaleTimeString("it-IT") : "non disponibile";
    const old = lastFeed <= 0 || Date.now()/1000-lastFeed > C.staleAfterSeconds;
    gpsStatus.textContent = `GPS: ${time} · ${vehicleMarkers.size} mezzi${gpsFailed ? " · Errore, ultimo dato valido" : old ? " · Feed non recente" : ""}`;
  }
  function vehiclePopup(v, route, destination) {
    const el = document.createElement("div");
    const title = document.createElement("strong"); title.textContent = `${route.route_type === 0 ? "Tram" : "Bus"} ${label(route)}`; el.append(title);
    for (const text of [`Destinazione: ${destination || "non disponibile"}`,`Mezzo: ${v.id}`,`GPS: ${ageText(v)}${stale(v) ? " · dato non recente o non verificabile" : ""}`]) { const d = document.createElement("div"); d.textContent=text; el.append(d); }
    return el;
  }
  function vehicleIcon(v, route, destination) {
    const card = document.createElement("div"); card.className = "atac-vehicle-card"; card.style.backgroundColor = selected.get(v.routeId);
    if (stale(v)) card.classList.add("atac-vehicle-old");
    const symbol = document.createElement("span"); symbol.textContent = route.route_type === 0 ? "🚋" : "🚌"; symbol.style.fontSize="18px"; card.append(symbol);
    const text = document.createElement("div"); text.className="atac-vehicle-text";
    const number = document.createElement("strong"); number.textContent=label(route); text.append(number);
    const dest = document.createElement("span"); dest.textContent=destination || "Dest. non disponibile"; text.append(dest); card.append(text);
    if (validNumber(v.bearing) && v.bearing >= 0 && v.bearing < 360) { const arrow=document.createElement("span"); arrow.className="atac-vehicle-arrow"; arrow.textContent="↑"; arrow.style.transform=`rotate(${v.bearing}deg)`; card.append(arrow); }
    return L.divIcon({className:"atac-vehicle-icon",html:card,iconSize:[142,50],iconAnchor:[71,50]});
  }
  function refreshVehicleAges() {
    for (const {marker,v,route,destination} of vehicleMarkers.values()) {
      marker.getElement()?.querySelector(".atac-vehicle-card")?.classList.toggle("atac-vehicle-old",stale(v));
      if (marker.isPopupOpen()) marker.setPopupContent(vehiclePopup(v,route,destination));
    }
    updateGpsStatus();
  }
  async function loadHeadsigns(vehicles) {
    const ids = [...new Set(vehicles.map(v=>v.tripId).filter(id=>typeof id === "string" && id && !headsignCache.has(id)))];
    for (let i=0;i<ids.length;i+=40) {
      const batch=ids.slice(i,i+40);
      const filter="in.("+batch.map(id=>'"'+id.replace(/\\/g,"\\\\").replace(/"/g,'\\"')+'"').join(",")+")";
      const rows=await readAll("atac_trips",{select:"trip_id,route_id,headsign",trip_id:filter,order:"trip_id.asc"});
      for (const id of batch) headsignCache.set(id,null);
      for (const row of rows) headsignCache.set(row.trip_id,row);
    }
  }
  function clearVehicles() { vehicleLayer?.clearLayers(); vehicleMarkers.clear(); }
  function selectionChanged() {
    gpsGeneration++; lastFeed=null; gpsFailed=false;
    for (const [id,item] of vehicleMarkers) if (!selected.has(item.v.routeId)) { vehicleLayer.removeLayer(item.marker); vehicleMarkers.delete(id); }
    updateGpsStatus();
    if (selected.size) void pollGps(); else clearVehicles();
  }
  async function pollGps() {
    if (!vehicleLayer || !selected.size || document.hidden || busy) return;
    if (gpsRunning) { gpsPending=true; return; }
    gpsRunning=true; const generation=gpsGeneration;
    try {
      const {data} = await request(C.gpsFunction,{edge:true,method:"POST",body:{routeIds:[...selected.keys()]}});
      if (generation!==gpsGeneration || document.hidden || busy) return;
      if (!data?.ok || !Array.isArray(data.vehicles) || !validNumber(data.feedTimestamp)) throw new Error("Risposta GPS non valida");
      if (lastFeed!==null && data.feedTimestamp===lastFeed && data.feedTimestamp>0) { gpsFailed=false; refreshVehicleAges(); return; }
      const vehicles=data.vehicles.filter(v=>selected.has(v.routeId)&&typeof v.id==="string"&&validNumber(v.latitude)&&validNumber(v.longitude)&&Math.abs(v.latitude)<=90&&Math.abs(v.longitude)<=180);
      try { await loadHeadsigns(vehicles); } catch(error) { console.warn("ATAC Live: destinazioni non disponibili",error); }
      if (generation!==gpsGeneration || document.hidden || busy) return;
      gpsFailed=false; lastFeed=data.feedTimestamp;
      const seen=new Set();
      for (const v of vehicles) {
        const route=catalog.find(r=>r.route_id===v.routeId); if (!route) continue;
        const trip=headsignCache.get(v.tripId), destination=trip?.route_id===v.routeId ? trip.headsign : null;
        const id=v.id; seen.add(id); let item=vehicleMarkers.get(id);
        if (!item) {
          const marker=L.marker([v.latitude,v.longitude],{pane:"atacVehicles",bubblingMouseEvents:false,icon:vehicleIcon(v,route,destination)}).addTo(vehicleLayer);
          item={marker,v,route,destination}; marker.bindPopup(()=>vehiclePopup(item.v,item.route,item.destination)); vehicleMarkers.set(id,item);
        } else {
          item.marker.setLatLng([v.latitude,v.longitude]); item.marker.setIcon(vehicleIcon(v,route,destination));
          Object.assign(item,{v,route,destination}); if (item.marker.isPopupOpen()) item.marker.setPopupContent(vehiclePopup(v,route,destination));
        }
      }
      for (const [id,item] of vehicleMarkers) if (!seen.has(id)) { vehicleLayer.removeLayer(item.marker); vehicleMarkers.delete(id); }
      refreshVehicleAges();
    } catch(error) { if (generation===gpsGeneration) { gpsFailed=true; refreshVehicleAges(); console.warn("ATAC Live GPS",error); } }
    finally { gpsRunning=false; if (gpsPending) { gpsPending=false; void pollGps(); } }
  }
  function startGpsTimer() { clearInterval(gpsTimer); if (!document.hidden) gpsTimer=setInterval(()=>{refreshVehicleAges(); void pollGps();},C.gpsIntervalMs); }
  document.addEventListener("visibilitychange",()=>{ if (document.hidden) { clearInterval(gpsTimer); gpsGeneration++; } else { startGpsTimer(); void pollGps(); } });
  startGpsTimer();
  $("atac-place-form").addEventListener("submit", searchPlace);
  $("atac-locate").addEventListener("click", locate);
  lineInput.addEventListener("input", renderResults);
  restoreSelection();
  try { initMap(); } catch (error) { mapMessage(`Mappa non disponibile: ${error.message || error}`, true); }
  // Prima verifica l'admin (e l'eventuale rinnovo OTP), poi carica il catalogo.
  void init().then(loadCatalog);
})();
