window.ATACLIVE_CONFIG = Object.freeze({
  supabaseUrl: "https://pcpsbrnhfhzkjlnstgfr.supabase.co",
  // Chiave pubblica ATRALAB; la sicurezza è affidata alla sessione OTP e alle RLS.
  supabasePublicKey: "sb_publishable_IRKqtPwpSGWd-YbnyvXqsg_DFKZSotn",
  batchSize: 1000,
  readPageSize: 500,
  mapCenter: [41.9028, 12.4964],
  mapZoom: 12,
  referenceZoom: 16,
  storageKey: "ataclive-selected-lines",
  nominatimUrl: "https://nominatim.openstreetmap.org/search",
  tileUrl: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
  palette: ["#2563eb", "#b45309", "#15803d", "#be185d", "#7e22ce", "#087e8b", "#b91c1c", "#475569"],
  requestTimeoutMs: 120000
});
