// Ambil elemen HTML berdasarkan id
const $ = (id) => document.getElementById(id);

// Gambar kosong 1x1, dipakai untuk memutus koneksi stream
const KOSONG = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

let host = "";            // IP ESP32
let streaming = false;
let jumlahFoto = 0;
let urlFoto = null;

function catat(pesan) {
  const li = document.createElement("li");
  li.textContent = `${new Date().toLocaleTimeString("id-ID")} - ${pesan}`;
  $("log").prepend(li);
}

function setStatus(teks, terhubung) {
  $("status").textContent = teks;
  $("status").className = "badge " + (terhubung ? "on" : "off");
}

// ---------- 1. Koneksi ----------
async function hubungkan() {
  // Buang "http://" dan "/" jika ikut diketik
  const ip = $("ip").value.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (!ip) return catat("Isi alamat IP terlebih dahulu");

  hentikanStream();
  $("btnStream").disabled = true;
  $("btnCapture").disabled = true;
  setStatus("Menghubungkan...", false);

  try {
    // /status disediakan CameraWebServer
    const res = await fetch(`http://${ip}/status`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await res.json();

    host = ip;
    setStatus("Terhubung", true);
    $("btnStream").disabled = false;
    $("btnCapture").disabled = false;
    catat(`Terhubung ke ${host}`);
    try { localStorage.setItem("espIp", host); } catch (e) { /* abaikan */ }
  } catch (err) {
    setStatus("Gagal terhubung", false);
    catat(`Gagal terhubung: ${err.message}`);
  }
}

// ---------- 2. Live streaming ----------
function mulaiStream() {
  streaming = true;
  $("btnStream").textContent = "Hentikan Stream";
  $("infoStream").textContent = "Memuat stream...";
  // Stream ada di port 81. Parameter t mencegah cache.
  $("stream").src = `http://${host}:81/stream?t=${Date.now()}`;
}

function hentikanStream() {
  streaming = false;
  $("stream").src = KOSONG;
  $("stream").hidden = true;
  $("infoStream").hidden = false;
  $("infoStream").textContent = "Stream belum dimulai";
  $("btnStream").textContent = "Mulai Stream";
}

$("stream").addEventListener("load", () => {
  if (!streaming) return;
  $("stream").hidden = false;
  $("infoStream").hidden = true;
  $("mResolusi").textContent =
    `${$("stream").naturalWidth} x ${$("stream").naturalHeight}`;
});

$("stream").addEventListener("error", () => {
  if (!streaming) return;
  hentikanStream();
  $("infoStream").textContent = "Stream gagal";
  catat("Stream gagal. Tutup tab lain yang sedang membuka stream.");
});

// ---------- 3. Capture ----------
async function capture() {
  $("btnCapture").disabled = true;
  const mulai = performance.now();

  try {
    const res = await fetch(`http://${host}/capture?t=${Date.now()}`, {
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const blob = await res.blob();            // data JPEG
    const lama = Math.round(performance.now() - mulai);

    if (urlFoto) URL.revokeObjectURL(urlFoto); // bebaskan foto lama
    urlFoto = URL.createObjectURL(blob);

    $("foto").src = urlFoto;
    $("foto").hidden = false;
    $("infoFoto").hidden = true;

    $("unduh").href = urlFoto;
    $("unduh").download = `capture-${Date.now()}.jpg`;
    $("unduh").hidden = false;

    jumlahFoto++;
    $("mJumlah").textContent = jumlahFoto;
    $("mUkuran").textContent = `${(blob.size / 1024).toFixed(1)} KB`;
    $("mWaktu").textContent = `${lama} ms`;
    catat("Capture berhasil");
  } catch (err) {
    catat(`Capture gagal: ${err.message}`);
  } finally {
    $("btnCapture").disabled = false;
  }
}

// ---------- Pasang tombol ----------
$("btnHubungkan").addEventListener("click", hubungkan);
$("btnStream").addEventListener("click", () => (streaming ? hentikanStream() : mulaiStream()));
$("btnCapture").addEventListener("click", capture);

// Isi ulang IP terakhir
try { $("ip").value = localStorage.getItem("espIp") || ""; } catch (e) { /* abaikan */ }
