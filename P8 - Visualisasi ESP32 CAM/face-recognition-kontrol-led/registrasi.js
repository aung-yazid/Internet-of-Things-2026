// ===== Tahap 7B: Registrasi wajah =====
// Menyimpan nama + descriptor (128 angka) di localStorage browser ini.
// Foto TIDAK disimpan. Tidak ada data yang dikirim ke server.

const KUNCI_DATA = "wajahTerdaftar";
const JUMLAH_SAMPEL = 5;        // sampel per orang
const JEDA_SAMPEL_MS = 700;     // jeda antar percobaan, agar sudut/ekspresi bervariasi
const MAKS_PERCOBAAN = 25;      // batas percobaan sebelum dibatalkan
const MIN_LEBAR_WAJAH = 50;     // lebar wajah minimal (piksel pada frame QVGA)
const BATAS_KONSISTEN = 0.5;    // jarak antar sampel; di atas ini diberi peringatan

let dataWajah = bacaDataWajah();
let terhubungDaftar = false;
let sedangDaftar = false;
let modelPengenalanSiap = false;
const kanvasAmbil = document.createElement("canvas");  // kanvas tersembunyi untuk sampel

// ---------- Penyimpanan ----------
// Memeriksa dan membersihkan data. Mengembalikan array bersih, atau null jika bentuknya salah.
function bersihkanData(arr) {
  if (!Array.isArray(arr)) return null;
  const hasil = [];
  for (const item of arr) {
    if (!item || typeof item.nama !== "string" || !item.nama.trim() || item.nama.length > 40) return null;
    if (!Array.isArray(item.descriptors) || item.descriptors.length < 1 || item.descriptors.length > 20) return null;
    for (const d of item.descriptors) {
      if (!Array.isArray(d) || d.length !== 128 || !d.every((v) => typeof v === "number" && isFinite(v))) return null;
    }
    hasil.push({
      nama: item.nama.trim(),
      descriptors: item.descriptors,
      dibuat: typeof item.dibuat === "string" ? item.dibuat : new Date().toISOString(),
    });
  }
  return hasil;
}

function bacaDataWajah() {
  try {
    const mentah = localStorage.getItem(KUNCI_DATA);
    return (mentah && bersihkanData(JSON.parse(mentah))) || [];
  } catch (e) {
    return [];
  }
}

function simpanDataWajah() {
  try {
    localStorage.setItem(KUNCI_DATA, JSON.stringify(dataWajah));
    return true;
  } catch (e) {
    catat("Gagal menyimpan data (penyimpanan browser penuh atau diblokir)");
    return false;
  }
}

// ---------- Tampilan ----------
function gambarDaftar() {
  const ul = $("daftarWajah");
  ul.textContent = "";
  for (const orang of dataWajah) {
    const li = document.createElement("li");
    const teks = document.createElement("span");
    // textContent (bukan innerHTML) supaya nama dari file impor tidak bisa menyisipkan kode
    teks.textContent =
      `${orang.nama} - ${orang.descriptors.length} sampel - ` +
      new Date(orang.dibuat).toLocaleDateString("id-ID");
    const tombol = document.createElement("button");
    tombol.textContent = "Hapus";
    tombol.addEventListener("click", () => hapusOrang(orang.nama));
    li.append(teks, tombol);
    ul.append(li);
  }
  $("kosongDaftar").hidden = dataWajah.length > 0;
  $("jumlahTerdaftar").textContent = `(${dataWajah.length} terdaftar)`;
  $("btnEkspor").disabled = dataWajah.length === 0;
  $("btnHapusSemua").disabled = dataWajah.length === 0;
}

function perbaruiTombolDaftar() {
  const siap = terhubungDaftar && $("namaWajah").value.trim() !== "" && $("setuju").checked && !sedangDaftar;
  $("btnDaftar").disabled = !siap;
}

function aktifkanTombolDaftar(aktif) {
  terhubungDaftar = aktif;   // jika false saat mendaftar, proses pendaftaran berhenti
  $("statusDaftar").textContent = aktif
    ? "Isi nama, centang persetujuan, mulai stream, lalu klik Daftarkan."
    : "Hubungkan dan mulai stream terlebih dahulu.";
  perbaruiTombolDaftar();
}

// ---------- Model ----------
async function muatModelPengenalan() {
  if (modelPengenalanSiap) return;
  await muatModel();   // detektor wajah (dari wajah.js)
  $("statusDaftar").textContent = "Memuat model pengenalan...";
  await Promise.all([
    faceapi.nets.faceLandmark68Net.loadFromUri("models"),
    faceapi.nets.faceRecognitionNet.loadFromUri("models"),
  ]);
  modelPengenalanSiap = true;
  catat("Model pengenalan wajah dimuat");
}

// ---------- Pengambilan sampel ----------
// Hasil: {descriptor} jika berhasil, {saran} jika perlu dicoba lagi, {fatal} jika harus berhenti
async function ambilSatuDescriptor() {
  const ada = await ambilFrame(kanvasAmbil);
  if (!ada) return { fatal: "Stream belum aktif. Klik Mulai Stream dulu." };

  const hasil = await faceapi
    .detectAllFaces(kanvasAmbil, new faceapi.TinyFaceDetectorOptions({ inputSize: UKURAN_INPUT, scoreThreshold: AMBANG_SKOR }))
    .withFaceLandmarks()
    .withFaceDescriptors();

  if (hasil.length === 0) return { saran: "Wajah tidak terlihat" };
  if (hasil.length > 1) return { saran: "Hanya satu wajah boleh ada di frame" };
  if (hasil[0].detection.box.width < MIN_LEBAR_WAJAH) return { saran: "Dekatkan wajah ke kamera" };
  return { descriptor: Array.from(hasil[0].descriptor, (v) => Math.round(v * 1e5) / 1e5) };
}

// Jarak antar semua pasangan sampel: rata-rata dan terbesar
function jarakAntarSampel(daftar) {
  const jarak = [];
  for (let i = 0; i < daftar.length; i++) {
    for (let j = i + 1; j < daftar.length; j++) {
      jarak.push(faceapi.euclideanDistance(daftar[i], daftar[j]));
    }
  }
  return {
    rata: jarak.reduce((a, b) => a + b, 0) / jarak.length,
    maks: Math.max(...jarak),
  };
}

async function daftarkan() {
  const nama = $("namaWajah").value.trim();
  if (!nama || !$("setuju").checked) return;
  if (dataWajah.some((o) => o.nama === nama) && !confirm(`"${nama}" sudah terdaftar. Timpa datanya?`)) return;

  sedangDaftar = true;
  perbaruiTombolDaftar();
  const status = $("statusDaftar");
  const sampel = [];

  try {
    status.textContent = "Menyiapkan model...";
    await muatModelPengenalan();

    let percobaan = 0;
    let saran = "";
    while (sampel.length < JUMLAH_SAMPEL && percobaan < MAKS_PERCOBAAN) {
      if (!terhubungDaftar) throw new Error("Koneksi terputus");
      percobaan++;
      const r = await ambilSatuDescriptor();
      if (r.fatal) throw new Error(r.fatal);
      if (r.descriptor) {
        sampel.push(r.descriptor);
        saran = "";
      } else {
        saran = r.saran;
      }
      status.textContent = `Sampel ${sampel.length}/${JUMLAH_SAMPEL}` + (saran ? ` - ${saran}` : " - ubah sedikit posisi kepala");
      await new Promise((ok) => setTimeout(ok, JEDA_SAMPEL_MS));
    }

    if (sampel.length < JUMLAH_SAMPEL) {
      status.textContent = `Gagal: hanya ${sampel.length} sampel terkumpul. Perbaiki cahaya/posisi lalu coba lagi.`;
      catat(`Registrasi "${nama}" gagal (sampel kurang)`);
      return;
    }

    const { rata, maks } = jarakAntarSampel(sampel);
    if (maks > BATAS_KONSISTEN) {
      const lanjut = confirm(
        `Sampel kurang konsisten (jarak terbesar ${maks.toFixed(2)}, batas ${BATAS_KONSISTEN}).\n` +
        "Biasanya karena cahaya berubah atau wajah bergerak. Tetap simpan?"
      );
      if (!lanjut) {
        status.textContent = "Registrasi dibatalkan. Coba lagi dengan cahaya merata dan wajah menghadap kamera.";
        catat(`Registrasi "${nama}" dibatalkan (sampel tidak konsisten)`);
        return;
      }
    }

    dataWajah = dataWajah.filter((o) => o.nama !== nama);
    dataWajah.push({ nama, descriptors: sampel, dibuat: new Date().toISOString() });
    if (!simpanDataWajah()) return;

    gambarDaftar();
    status.textContent = `Berhasil: "${nama}" terdaftar (${sampel.length} sampel, jarak rata-rata ${rata.toFixed(2)}, terbesar ${maks.toFixed(2)}).`;
    catat(`Wajah "${nama}" terdaftar`);
    $("namaWajah").value = "";
    $("setuju").checked = false;   // persetujuan harus dicentang ulang untuk setiap orang
  } catch (err) {
    if (err.name === "SecurityError") {
      status.textContent = 'Kanvas terkunci (CORS). Ubah SUMBER_FRAME menjadi "capture" di wajah.js.';
    } else {
      status.textContent = `Registrasi gagal: ${err.message}`;
    }
    catat(`Registrasi gagal: ${err.message}`);
  } finally {
    sedangDaftar = false;
    perbaruiTombolDaftar();
  }
}

// ---------- Hapus, ekspor, impor ----------
function hapusOrang(nama) {
  if (!confirm(`Hapus data wajah "${nama}"?`)) return;
  dataWajah = dataWajah.filter((o) => o.nama !== nama);
  simpanDataWajah();
  gambarDaftar();
  catat(`Data wajah "${nama}" dihapus`);
}

function hapusSemua() {
  if (!confirm(`Hapus SEMUA data wajah (${dataWajah.length} orang)? Tindakan ini tidak bisa dibatalkan.`)) return;
  dataWajah = [];
  simpanDataWajah();
  gambarDaftar();
  catat("Semua data wajah dihapus");
}

function ekspor() {
  const blob = new Blob([JSON.stringify(dataWajah)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `wajah-terdaftar-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  catat("Data wajah diekspor. File berisi data biometrik, simpan dengan aman.");
}

async function impor(berkas) {
  try {
    const baru = bersihkanData(JSON.parse(await berkas.text()));
    if (!baru) throw new Error("format file tidak sesuai");
    if (!confirm(`Impor ${baru.length} orang? Nama yang sama akan ditimpa.`)) return;
    const namaBaru = new Set(baru.map((o) => o.nama));
    dataWajah = dataWajah.filter((o) => !namaBaru.has(o.nama)).concat(baru);
    simpanDataWajah();
    gambarDaftar();
    catat(`Impor berhasil: ${baru.length} orang`);
  } catch (err) {
    catat(`Impor gagal: ${err.message}`);
  }
}

// ---------- Pasang tombol ----------
$("namaWajah").addEventListener("input", perbaruiTombolDaftar);
$("setuju").addEventListener("change", perbaruiTombolDaftar);
$("btnDaftar").addEventListener("click", daftarkan);
$("btnHapusSemua").addEventListener("click", hapusSemua);
$("btnEkspor").addEventListener("click", ekspor);
$("btnImpor").addEventListener("click", () => $("berkasImpor").click());
$("berkasImpor").addEventListener("change", (e) => {
  if (e.target.files[0]) impor(e.target.files[0]);
  e.target.value = "";   // agar file yang sama bisa dipilih lagi
});

gambarDaftar();
