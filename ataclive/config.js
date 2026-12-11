window.ATACLIVE_CONFIG = Object.freeze({
  supabaseUrl: "https://pcpsbrnhfhzkjlnstgfr.supabase.co",
  // Lasciare vuoto per recuperare la chiave pubblica dagli script ATRALAB.
  // Se necessario, indicare qui esclusivamente la publishable/anon key.
  supabasePublicKey: "",
  publicKeySources: ["/js/include.js", "/js/auth.js"],
  batchSize: 1000,
  requestTimeoutMs: 120000
});
