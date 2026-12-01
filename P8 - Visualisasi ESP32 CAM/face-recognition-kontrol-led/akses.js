// Prinsip: perintah ke ESP32 hanya dikirim jika TARGET LED berbeda dari kondisi LED yang
// dilaporkan ESP32. Jadi status yang sama berulang kali tidak menghasilkan perintah baru.
// Aman-gagal: jika frame hilang, pengenalan berhenti, atau mode dimatikan, LED dimatikan.

const TANPA_FRAME_MS = 2000; // frame hilang selama ini -> LED dimatikan segera
const ULANG_KIRIM_MS = 2000; // jeda mengulang perintah yang gagal
const MAKS_GAGAL = 5; // berhenti mengulang setelah sekian kali gagal berturut-turut

let aksesAktif = false;
let terhubungAkses = false;
let targetLed = 0; // yang DIINGINKAN: 0 atau 1
let ledTerkonfirmasi = null; // yang DILAPORKAN ESP32: 0, 1, atau null (belum diketahui)
let sedangKirim = false;
let timerMati = null;
let timerUlang = null;
let tanpaFrameSejak = null;
let gagalBeruntun = 0;
let jumlahPerintah = 0;

function aktifkanTombolAkses(aktif) {
  terhubungAkses = aktif;
  $("btnAkses").disabled = !aktif;
}

function jedaMatiMs() {
  return parseFloat($("jedaMati").value) * 1000;
}

function tampilkanAkses() {
  const el = $("statusAkses");
  if (!aksesAktif) {
    el.textContent = "Akses otomatis nonaktif";
    el.className = "status-kenal kenal-kosong";
  } else {
    el.textContent = `Akses otomatis AKTIF - target LED: ${targetLed === 1 ? "ON" : "OFF"}`;
    el.className =
      "status-kenal " + (targetLed === 1 ? "kenal-ya" : "kenal-tidak");
  }
  $("mPerintah").textContent = jumlahPerintah;
}

// Kirim perintah HANYA jika target berbeda dari kondisi LED sebenarnya
async function sinkronkanLed() {
  if (sedangKirim || ledTerkonfirmasi === targetLed) return;
  sedangKirim = true;
  let gagal = false;
  try {
    const res = await fetch(`http://${host}/api/led?state=${targetLed}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    ledTerkonfirmasi = data.led; // kondisi dari jawaban ESP32, bukan tebakan
    jumlahPerintah++;
    gagalBeruntun = 0;
    tampilkanLed(data.led);
    catat(
      `LED otomatis: ${data.led === 1 ? "ON" : "OFF"} (${$("mAlasan").textContent})`,
    );
  } catch (err) {
    gagal = true;
    gagalBeruntun++;
    catat(`Perintah LED otomatis gagal: ${err.message}`);
    if (gagalBeruntun < MAKS_GAGAL) {
      clearTimeout(timerUlang);
      timerUlang = setTimeout(sinkronkanLed, ULANG_KIRIM_MS);
    } else {
      catat(
        "Berhenti mengulang perintah LED setelah beberapa kali gagal. Periksa koneksi ESP32.",
      );
    }
  } finally {
    sedangKirim = false;
    tampilkanAkses();
  }
  // Jika target berubah saat perintah sedang dikirim, sinkronkan lagi
  if (!gagal && ledTerkonfirmasi !== targetLed) sinkronkanLed();
}

function terapkanTarget(nilai, alasan) {
  if (targetLed === nilai) return;
  targetLed = nilai;
  $("mAlasan").textContent = alasan;
  gagalBeruntun = 0;
  tampilkanAkses();
  sinkronkanLed();
}

// nilai 1 = nyalakan segera. nilai 0 = matikan setelah ditahan (kecuali segera = true).
function aturTarget(nilai, segera, alasan) {
  if (!aksesAktif) return;
  if (nilai === 1) {
    clearTimeout(timerMati); // batalkan rencana mematikan (wajah kembali sebelum jeda habis)
    timerMati = null;
    terapkanTarget(1, alasan);
    return;
  }
  if (segera) {
    clearTimeout(timerMati);
    timerMati = null;
    terapkanTarget(0, alasan);
    return;
  }
  if (targetLed === 0 || timerMati !== null) return; // sudah OFF, atau sudah menunggu
  timerMati = setTimeout(() => {
    timerMati = null;
    terapkanTarget(0, alasan);
  }, jedaMatiMs());
}

// Dipanggil pengenalan.js pada setiap frame, dengan status STABIL
function tanganiStatusAkses(kunci) {
  if (kunci.startsWith("dikenal:"))
    aturTarget(1, false, `dikenal: ${kunci.slice(8)}`);
  else
    aturTarget(
      0,
      false,
      kunci === "asing" ? "wajah tidak dikenal" : "tidak ada wajah",
    );
}

// Dipanggil pengenalan.js pada setiap putaran: apakah ada frame dari stream?
function tanganiFrame(ada) {
  if (!aksesAktif) return;
  if (ada) {
    tanpaFrameSejak = null;
    return;
  }
  if (tanpaFrameSejak === null) tanpaFrameSejak = Date.now();
  else if (Date.now() - tanpaFrameSejak >= TANPA_FRAME_MS)
    aturTarget(0, true, "stream terputus");
}

async function mulaiAkses() {
  $("btnAkses").disabled = true;
  if (dataWajah.length === 0) {
    $("statusAkses").textContent =
      "Belum ada wajah terdaftar. Daftarkan dulu di panel Registrasi.";
    $("statusAkses").className = "status-kenal kenal-kosong";
    aktifkanTombolAkses(terhubungAkses);
    return;
  }
  if (!kenalAktif) await mulaiPengenalan();
  if (!kenalAktif) {
    catat("Akses otomatis batal: pengenalan wajah tidak berjalan");
    aktifkanTombolAkses(terhubungAkses);
    return;
  }
  // Baca kondisi LED sebenarnya, supaya perintah pertama tepat
  try {
    const res = await fetch(`http://${host}/api/led`, {
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    ledTerkonfirmasi = (await res.json()).led;
    tampilkanLed(ledTerkonfirmasi);
  } catch (err) {
    ledTerkonfirmasi = null;
    catat(`Gagal membaca status LED: ${err.message}`);
  }
  aksesAktif = true;
  targetLed = 0;
  jumlahPerintah = 0;
  gagalBeruntun = 0;
  tanpaFrameSejak = null;
  $("mAlasan").textContent = "mode dimulai";
  aktifkanTombolLed(false); // tombol manual dikunci agar tidak bertabrakan
  $("btnAkses").textContent = "Matikan Akses Otomatis";
  aktifkanTombolAkses(terhubungAkses);
  tampilkanAkses();
  catat("Akses otomatis diaktifkan");
  sinkronkanLed(); // mulai dari OFF (jika LED sedang ON)
}

function hentikanAkses(kirimOff) {
  if (!aksesAktif) return;
  aksesAktif = false;
  clearTimeout(timerMati);
  timerMati = null;
  tanpaFrameSejak = null;
  targetLed = 0;
  $("mAlasan").textContent = "mode dimatikan";
  $("btnAkses").textContent = "Aktifkan Akses Otomatis";
  aktifkanTombolLed(terhubungAkses); // tombol manual aktif kembali
  tampilkanAkses();
  catat("Akses otomatis dimatikan");
  if (kirimOff) {
    gagalBeruntun = 0;
    sinkronkanLed(); // pastikan LED padam
  }
}

$("btnAkses").addEventListener("click", () =>
  aksesAktif ? hentikanAkses(true) : mulaiAkses(),
);
$("jedaMati").addEventListener("input", () => {
  $("nilaiJeda").textContent = parseFloat($("jedaMati").value).toFixed(1);
});

// Upaya terbaik: jika tab ditutup saat LED ON, minta ESP32 mematikan LED.
// Tidak dijamin berhasil. Perlindungan sesungguhnya butuh pengaman di firmware.
window.addEventListener("pagehide", () => {
  if (aksesAktif && ledTerkonfirmasi === 1 && host) {
    fetch(`http://${host}/api/led?state=0`, { keepalive: true }).catch(
      () => {},
    );
  }
});
