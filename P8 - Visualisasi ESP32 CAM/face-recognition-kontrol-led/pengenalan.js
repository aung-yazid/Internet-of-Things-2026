// ===== Tahap 7C: Pengenalan wajah =====
// Membandingkan wajah di kamera dengan data yang didaftarkan di Tahap 7B.
// Jarak (Euclidean) antar descriptor: kecil = mirip. Dikenal jika jarak terbaik <= ambang.
// Belum mengontrol LED (itu Tahap 8). Semua diproses di browser.

const FRAME_STABIL = 3;   // status baru dipakai setelah sama sebanyak ini frame berturut-turut

let kenalAktif = false;
let terhubungKenal = false;
let galatKenal = 0;
let statusStabil = null;       // "kosong" | "asing" | "dikenal:NAMA"
let kandidatStatus = null;
let hitungKandidat = 0;
let waktuKenalTerakhir = 0;

function aktifkanTombolPengenalan(aktif) {
  terhubungKenal = aktif;
  $("btnKenali").disabled = !aktif;
}

function ambangSekarang() {
  return parseFloat($("ambang").value);
}

// Jarak rata-rata descriptor wajah di kamera ke semua sampel satu orang
function jarakKeOrang(descriptor, orang) {
  const jarak = orang.descriptors.map((d) => faceapi.euclideanDistance(descriptor, d));
  return jarak.reduce((a, b) => a + b, 0) / jarak.length;
}

// Mengembalikan {nama, jarak} orang terdekat, dan daftar jarak ke semua orang
function cariPalingMirip(descriptor) {
  const semua = dataWajah.map((o) => ({ nama: o.nama, jarak: jarakKeOrang(descriptor, o) }));
  semua.sort((a, b) => a.jarak - b.jarak);
  return { terbaik: semua[0] || null, semua };
}

// Penstabil: kembalikan true jika status stabil berubah pada frame ini
function perbaruiStabil(mentah) {
  if (mentah === kandidatStatus) hitungKandidat++;
  else { kandidatStatus = mentah; hitungKandidat = 1; }
  if (hitungKandidat >= FRAME_STABIL && mentah !== statusStabil) {
    statusStabil = mentah;
    return true;
  }
  return false;
}

function teksStatus(kunci) {
  if (kunci === null) return { teks: "Mengumpulkan frame...", kelas: "kenal-kosong" };
  if (kunci === "kosong") return { teks: "TIDAK ADA WAJAH", kelas: "kenal-kosong" };
  if (kunci === "asing") return { teks: "TIDAK DIKENAL", kelas: "kenal-tidak" };
  return { teks: `DIKENAL: ${kunci.slice(8)}`, kelas: "kenal-ya" };   // "dikenal:" = 8 huruf
}

function tampilkanStatus() {
  const { teks, kelas } = teksStatus(statusStabil);
  $("statusKenal").textContent = teks;
  $("statusKenal").className = "status-kenal " + kelas;
}

function gambarKotakKenal(daftar) {
  ctx.lineWidth = 2;
  ctx.font = "14px system-ui, sans-serif";
  for (const f of daftar) {
    const warna = f.dikenal ? "#22c55e" : "#ef4444";
    ctx.strokeStyle = warna;
    ctx.fillStyle = warna;
    const { x, y, width, height } = f.box;
    ctx.strokeRect(x, y, width, height);
    const label = f.cocok.terbaik
      ? `${f.dikenal ? f.cocok.terbaik.nama : "Tidak dikenal"} ${f.cocok.terbaik.jarak.toFixed(2)}`
      : "Tidak dikenal";
    ctx.fillText(label, x + 2, Math.max(14, y - 4));
  }
}

async function putaranKenal() {
  if (!kenalAktif) return;
  try {
    const ada = await ambilFrame();
    tanganiFrame(ada);   // pengawas: jika frame hilang terlalu lama, LED dimatikan
    if (!ada) {
      $("kanvasWajah").hidden = true;
      $("infoWajah").hidden = false;
      $("infoWajah").textContent = "Menunggu stream... (klik Mulai Stream)";
    } else {
      $("kanvasWajah").hidden = false;
      $("infoWajah").hidden = true;

      const t0 = performance.now();
      const hasil = await faceapi
        .detectAllFaces(kanvas, new faceapi.TinyFaceDetectorOptions({ inputSize: UKURAN_INPUT, scoreThreshold: AMBANG_SKOR }))
        .withFaceLandmarks()
        .withFaceDescriptors();
      const durasi = Math.round(performance.now() - t0);

      const ambang = ambangSekarang();
      const wajahWajah = hasil.map((h) => {
        const cocok = cariPalingMirip(h.descriptor);
        return { box: h.detection.box, cocok, dikenal: !!cocok.terbaik && cocok.terbaik.jarak <= ambang };
      });
      gambarKotakKenal(wajahWajah);

      // Status mentah frame ini. Aturan: jika ADA wajah dikenal, statusnya "dikenal".
      // Kebijakan beberapa wajah (dipilih di panel Akses Otomatis):
      //   "semua" = status dikenal hanya jika SEMUA wajah di frame dikenal (lebih aman)
      //   "ada"   = status dikenal jika ADA satu wajah dikenal
      let mentah = "kosong";
      const yangDikenal = wajahWajah.filter((f) => f.dikenal).sort((a, b) => a.cocok.terbaik.jarak - b.cocok.terbaik.jarak);
      const adaAsing = wajahWajah.some((f) => !f.dikenal);
      const kebijakan = $("kebijakan").value;
      if (yangDikenal.length > 0 && !(kebijakan === "semua" && adaAsing)) mentah = `dikenal:${yangDikenal[0].cocok.terbaik.nama}`;
      else if (wajahWajah.length > 0) mentah = "asing";

      if (perbaruiStabil(mentah)) {
        tampilkanStatus();
        catat(`Status: ${teksStatus(statusStabil).teks}`);
      }
      // Kirim status stabil ke kontrol LED pada SETIAP frame. Perintah ke ESP32 tetap hanya
      // dikirim saat target LED berbeda dari kondisi LED sebenarnya (lihat akses.js).
      if (statusStabil !== null) tanganiStatusAkses(statusStabil);

      // Detail untuk kalibrasi: jarak ke tiap orang pada wajah yang paling mirip
      const acuan = wajahWajah.slice().sort((a, b) => (a.cocok.terbaik?.jarak ?? 9) - (b.cocok.terbaik?.jarak ?? 9))[0];
      $("detailKenal").textContent = acuan
        ? `Frame ini: ${teksStatus(mentah).teks} | Jarak: ` +
          acuan.cocok.semua.map((s) => `${s.nama} ${s.jarak.toFixed(2)}`).join(", ") +
          ` | Ambang ${ambang.toFixed(2)} | Konfirmasi ${Math.min(hitungKandidat, FRAME_STABIL)}/${FRAME_STABIL}`
        : `Frame ini: ${teksStatus(mentah).teks} | Konfirmasi ${Math.min(hitungKandidat, FRAME_STABIL)}/${FRAME_STABIL}`;

      const sekarang = performance.now();
      if (waktuKenalTerakhir) $("wFps").textContent = (1000 / (sekarang - waktuKenalTerakhir)).toFixed(1);
      waktuKenalTerakhir = sekarang;
      $("wJumlah").textContent = hasil.length;
      $("wWaktu").textContent = `${durasi} ms`;
    }
    galatKenal = 0;
  } catch (err) {
    galatKenal++;
    if (err.name === "SecurityError") {
      catat('Kanvas terkunci (CORS). Ubah SUMBER_FRAME menjadi "capture" di wajah.js');
    } else {
      catat(`Pengenalan error: ${err.message}`);
    }
    if (galatKenal >= 3) {
      hentikanPengenalan();
      catat("Pengenalan dihentikan setelah 3 error berturut-turut");
      return;
    }
  }
  setTimeout(putaranKenal, JEDA_MS);
}

async function mulaiPengenalan() {
  if (dataWajah.length === 0) {
    $("statusKenal").textContent = "Belum ada wajah terdaftar. Daftarkan dulu di panel Registrasi.";
    $("statusKenal").className = "status-kenal kenal-kosong";
    return;
  }
  hentikanDeteksi();   // memakai kanvas yang sama
  $("btnKenali").disabled = true;
  try {
    await muatModelPengenalan();
  } catch (err) {
    catat(`Gagal memuat model: ${err.message}. Buka lewat Live Server dan cek folder models/`);
    aktifkanTombolPengenalan(terhubungKenal);
    return;
  }
  kenalAktif = true;
  galatKenal = 0;
  statusStabil = null;
  kandidatStatus = null;
  hitungKandidat = 0;
  waktuKenalTerakhir = 0;
  $("btnKenali").textContent = "Hentikan Pengenalan";
  $("btnKenali").disabled = false;
  tampilkanStatus();
  catat("Pengenalan wajah dimulai");
  putaranKenal();
}

function hentikanPengenalan() {
  const tadiAktif = kenalAktif;
  kenalAktif = false;
  $("btnKenali").textContent = "Mulai Pengenalan";
  if (!tadiAktif) return;   // tidak ada yang perlu dipulihkan
  hentikanAkses(true);      // tanpa pengenalan, kontrol LED otomatis harus berhenti dan LED dimatikan
  statusStabil = null;
  $("statusKenal").textContent = "Pengenalan belum dimulai";
  $("statusKenal").className = "status-kenal kenal-kosong";
  $("detailKenal").textContent = "Jarak kecil = mirip. Wajah dikenal jika jarak terbaik \u2264 ambang.";
  $("kanvasWajah").hidden = true;
  $("infoWajah").hidden = false;
  $("infoWajah").textContent = "Deteksi belum dimulai";
  $("wJumlah").textContent = "-";
  $("wWaktu").textContent = "-";
  $("wFps").textContent = "-";
  catat("Pengenalan wajah dihentikan");
}

$("btnKenali").addEventListener("click", () => (kenalAktif ? hentikanPengenalan() : mulaiPengenalan()));
$("ambang").addEventListener("input", () => {
  $("nilaiAmbang").textContent = ambangSekarang().toFixed(2);
});
