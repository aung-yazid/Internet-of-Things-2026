// Memakai face-api.js (fork @vladmandic) dengan model Tiny Face Detector.
// Semua proses terjadi di browser; tidak ada gambar yang dikirim keluar atau disimpan.

// Sumber gambar untuk dideteksi:
//   "stream"  = ambil dari tampilan stream (tidak menambah beban ESP32)
//   "capture" = ambil foto dari /capture berulang-ulang (cadangan jika "stream" kena CORS)
const SUMBER_FRAME = "stream";

const UKURAN_INPUT = 224; // kelipatan 32: 160, 224, 320 ... (besar = akurat tapi lambat)
const AMBANG_SKOR = 0.5; // minimal keyakinan agar dianggap wajah (0 - 1)
const JEDA_MS = 50; // jeda antar deteksi

const kanvas = $("kanvasWajah");
const ctx = kanvas.getContext("2d");

let modelSiap = false;
let mendeteksi = false;
let galatBeruntun = 0;
let jumlahSebelumnya = -1; // untuk mencatat log hanya saat jumlah wajah berubah
let waktuTerakhir = 0;

function aktifkanTombolWajah(aktif) {
  $("btnDeteksi").disabled = !aktif;
}

async function muatModel() {
  if (modelSiap) return;
  if (typeof faceapi === "undefined")
    throw new Error("lib/face-api.js tidak termuat");
  $("infoWajah").textContent = "Memuat model...";
  await faceapi.nets.tinyFaceDetector.loadFromUri("models");
  if (faceapi.tf && faceapi.tf.ready) await faceapi.tf.ready();
  modelSiap = true;
  const backend =
    faceapi.tf && faceapi.tf.getBackend ? faceapi.tf.getBackend() : "?";
  $("wBackend").textContent = backend;
  catat(`Model deteksi wajah dimuat (backend: ${backend})`);
}

// Gambar satu frame ke kanvas "target" (bawaan: kanvas tampilan).
// Mengembalikan false jika belum ada gambar.
async function ambilFrame(target = kanvas) {
  const c2 = target.getContext("2d");
  if (SUMBER_FRAME === "stream") {
    const img = $("stream");
    if (!streaming || img.hidden || !img.naturalWidth) return false;
    if (target.width !== img.naturalWidth) target.width = img.naturalWidth;
    if (target.height !== img.naturalHeight) target.height = img.naturalHeight;
    c2.drawImage(img, 0, 0);
    return true;
  }
  const res = await fetch(`http://${host}/capture?t=${Date.now()}`, {
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bmp = await createImageBitmap(await res.blob());
  target.width = bmp.width;
  target.height = bmp.height;
  c2.drawImage(bmp, 0, 0);
  bmp.close();
  return true;
}

function gambarKotak(hasil) {
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#22c55e";
  ctx.fillStyle = "#22c55e";
  ctx.font = "14px system-ui, sans-serif";
  for (const h of hasil) {
    const { x, y, width, height } = h.box;
    ctx.strokeRect(x, y, width, height);
    ctx.fillText(`${Math.round(h.score * 100)}%`, x + 2, Math.max(14, y - 4));
  }
}

async function putaran() {
  if (!mendeteksi) return;
  try {
    const ada = await ambilFrame();
    if (!ada) {
      $("kanvasWajah").hidden = true;
      $("infoWajah").hidden = false;
      $("infoWajah").textContent = "Menunggu stream... (klik Mulai Stream)";
    } else {
      $("kanvasWajah").hidden = false;
      $("infoWajah").hidden = true;

      const t0 = performance.now();
      const hasil = await faceapi.detectAllFaces(
        kanvas,
        new faceapi.TinyFaceDetectorOptions({
          inputSize: UKURAN_INPUT,
          scoreThreshold: AMBANG_SKOR,
        }),
      );
      const durasi = Math.round(performance.now() - t0);
      gambarKotak(hasil);

      const sekarang = performance.now();
      if (waktuTerakhir)
        $("wFps").textContent = (1000 / (sekarang - waktuTerakhir)).toFixed(1);
      waktuTerakhir = sekarang;

      $("wJumlah").textContent = hasil.length;
      $("wWaktu").textContent = `${durasi} ms`;

      // Catat ke log hanya jika jumlah wajah berubah (hindari banjir log)
      if (hasil.length !== jumlahSebelumnya) {
        catat(
          hasil.length === 0
            ? "Tidak ada wajah"
            : `Terdeteksi ${hasil.length} wajah`,
        );
        jumlahSebelumnya = hasil.length;
      }
    }
    galatBeruntun = 0;
  } catch (err) {
    galatBeruntun++;
    if (err.name === "SecurityError") {
      catat(
        'Kanvas terkunci (CORS). Ubah SUMBER_FRAME menjadi "capture" di wajah.js',
      );
    } else {
      catat(`Deteksi error: ${err.message}`);
    }
    if (galatBeruntun >= 3) {
      hentikanDeteksi();
      catat("Deteksi dihentikan setelah 3 error berturut-turut");
      return;
    }
  }
  setTimeout(putaran, JEDA_MS);
}

async function mulaiDeteksi() {
  hentikanPengenalan(); // pengenalan memakai kanvas yang sama
  $("btnDeteksi").disabled = true;
  try {
    await muatModel();
  } catch (err) {
    catat(
      `Gagal memuat model: ${err.message}. Buka lewat Live Server dan cek folder models/`,
    );
    $("infoWajah").textContent = "Model gagal dimuat";
    aktifkanTombolWajah(host !== "");
    return;
  }
  mendeteksi = true;
  galatBeruntun = 0;
  jumlahSebelumnya = -1;
  waktuTerakhir = 0;
  $("btnDeteksi").textContent = "Hentikan Deteksi";
  aktifkanTombolWajah(true);
  catat("Deteksi wajah dimulai");
  putaran();
}

function hentikanDeteksi() {
  const tadiAktif = mendeteksi;
  mendeteksi = false;
  $("btnDeteksi").textContent = "Mulai Deteksi";
  $("kanvasWajah").hidden = true;
  $("infoWajah").hidden = false;
  $("infoWajah").textContent = "Deteksi belum dimulai";
  $("wJumlah").textContent = "-";
  $("wWaktu").textContent = "-";
  $("wFps").textContent = "-";
  if (tadiAktif) catat("Deteksi wajah dihentikan");
}

$("btnDeteksi").addEventListener("click", () =>
  mendeteksi ? hentikanDeteksi() : mulaiDeteksi(),
);
