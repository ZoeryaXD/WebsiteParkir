const socket = io();

// Real-time Clock
setInterval(() => {
  document.getElementById('live-time').innerText = new Date().toLocaleTimeString();
}, 1000);

// Status Socket Connection
socket.on('connect', () => {
  const statusEl = document.getElementById('socket-status');
  statusEl.innerText = 'Connected (Real-time)';
  statusEl.className = 'text-xs px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30';
});

socket.on('disconnect', () => {
  const statusEl = document.getElementById('socket-status');
  statusEl.innerText = 'Disconnected';
  statusEl.className = 'text-xs px-3 py-1 rounded-full bg-rose-500/20 text-rose-400 border border-rose-500/30';
});

// ==========================================
// SOCKET LISTENERS
// ==========================================

// 1. Terima Perubahan Status Slot Parkir
socket.on('SLOT_UPDATE', (slots) => {
  renderParkingGrid(slots);
});

// 2. Terima Transaksi Selesai
socket.on('TRANSACTION_COMPLETED', (log) => {
  addTransactionRow(log);
});

loadParkingSlots();
loadTransactionHistory();

// ==========================================
// RENDER FUNCTIONS
// ==========================================

function renderParkingGrid(slots) {
  const gridContainer = document.getElementById('parking-grid');
  gridContainer.innerHTML = '';

  ['A', 'B', 'C', 'D'].forEach(block => {
    const rowSlots = slots.filter(slot => (slot.block || slot.id[0]) === block);
    const rowContainer = document.createElement('section');
    rowContainer.innerHTML = `
      <div class="flex items-baseline justify-between mb-3">
        <h3 class="font-semibold text-slate-200">Blok ${block}</h3>
        <p class="text-xs text-slate-400">${rowSlots.length} slot</p>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3"></div>
    `;
    const slotGrid = rowContainer.querySelector('div.grid');

    rowSlots.forEach(slot => {
    let cardBg = 'bg-emerald-950/40 border-emerald-600/50 text-emerald-200';
    let badgeBg = 'bg-emerald-500/20 text-emerald-300';
    let statusText = 'KOSONG';

    if (slot.status === 'TERISI') {
      cardBg = 'bg-rose-950/40 border-rose-600/50 text-rose-200';
      badgeBg = 'bg-rose-500/20 text-rose-300';
      statusText = 'TERISI';
    } else if (slot.bookedPlate) {
      cardBg = 'bg-amber-950/40 border-amber-600/50 text-amber-200';
      badgeBg = 'bg-amber-500/20 text-amber-300';
      statusText = 'BOOKED';
    }

    const html = `
      <div class="border ${cardBg} rounded-xl p-4 flex flex-col justify-between h-36 relative transition-all">
        <div class="flex justify-between items-start">
          <span class="font-extrabold text-xl">${slot.id}</span>
          <span class="text-[10px] px-2 py-0.5 rounded-full ${badgeBg} font-semibold">${statusText}</span>
        </div>
        
        <div class="space-y-1 text-xs">
          ${slot.bookedPlate ? `<p class="text-amber-400/90 text-[11px]">Booking: <b>${slot.bookedPlate}</b></p>` : ''}
          ${slot.currentPlate ? `<p class="text-rose-300 font-mono">🚗 Plat: <b>${slot.currentPlate}</b></p>` : ''}
        </div>

        <div class="text-[10px] text-slate-400">
          ${slot.entryTime ? `Masuk: ${new Date(slot.entryTime).toLocaleTimeString()}` : 'Siap Digunakan'}
        </div>
      </div>
    `;

      slotGrid.insertAdjacentHTML('beforeend', html);
    });

    gridContainer.appendChild(rowContainer);
  });
}

async function loadParkingSlots() {
  try {
    const response = await fetch('/api/slots');
    const result = await response.json();
    if (!response.ok || !result.success || !Array.isArray(result.data)) {
      throw new Error('Status slot parkir tidak dapat dimuat.');
    }
    renderParkingGrid(result.data);
  } catch (error) {
    console.error('Gagal memuat status slot parkir:', error);
  }
}

function addTransactionRow(log) {
  const tbody = document.getElementById('transaction-table');

  const transactionId = String(log.id || `${log.slotId}-${new Date(log.exitTime).getTime()}`);
  if (tbody.querySelector(`[data-transaction-id="${transactionId}"]`)) return;

  // Hapus baris kosong default jika ada
  if (tbody.children[0] && tbody.children[0].innerText.includes('Belum ada transaksi')) {
    tbody.innerHTML = '';
  }

  const row = `
    <tr data-transaction-id="${transactionId}" class="hover:bg-slate-700/30 transition">
      <td class="p-3 font-bold text-indigo-400">${log.slotId}</td>
      <td class="p-3 font-mono text-slate-200">${log.plate}</td>
      <td class="p-3">${log.durationMinutes} Menit</td>
      <td class="p-3 text-emerald-400 font-semibold">Rp ${log.totalCost.toLocaleString('id-ID')}</td>
      <td class="p-3 text-xs text-slate-400">${log.entryTime ? new Date(log.entryTime).toLocaleString('id-ID') : '-'}</td>
      <td class="p-3 text-xs text-slate-400">${new Date(log.exitTime).toLocaleString('id-ID')}</td>
    </tr>
  `;

  tbody.innerHTML = row + tbody.innerHTML;
}

async function loadTransactionHistory() {
  try {
    const response = await fetch('/api/transactions');
    const result = await response.json();
    if (!response.ok || !result.success || !Array.isArray(result.data)) {
      throw new Error('Riwayat transaksi tidak dapat dimuat.');
    }

    result.data.slice().reverse().forEach(addTransactionRow);
  } catch (error) {
    console.error('Gagal memuat riwayat transaksi:', error);
  }
}

// ==========================================
// SIMULATOR HANDLERS (API CALLS)
// ==========================================

async function simCheckGate() {
  const plateNumber = document.getElementById('sim-gate-plate').value;
  const resultDiv = document.getElementById('gate-result');

  const res = await fetch('/api/gate/check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ plateNumber })
  });

  const data = await res.json();
  resultDiv.classList.remove('hidden');
  resultDiv.replaceChildren();
  [
    `Status: ${data.access || '-'}`,
    `Tipe: ${data.type || '-'}`,
    data.message || ''
  ].forEach(text => {
    const line = document.createElement('p');
    line.textContent = text;
    resultDiv.append(line);
  });
  if (data.ticket?.qrImageDataUrl) {
    const qrImage = document.createElement('img');
    qrImage.src = data.ticket.qrImageDataUrl;
    qrImage.alt = 'QR tiket parkir';
    qrImage.className = 'mx-auto mt-3 w-40 rounded bg-white p-2';
    resultDiv.append(qrImage);
  }
}

async function simUpdateIR() {
  const slotId = document.getElementById('sim-ir-slot').value;
  const status = document.getElementById('sim-ir-status').value;

  await fetch('/api/slot/ir', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slotId, status })
  });
}

const qrCamera = document.getElementById('qr-camera');
const qrScanMessage = document.getElementById('qr-scan-message');
const qrContentInput = document.getElementById('qr-content');
const qrPaymentForm = document.getElementById('qr-payment-form');
let qrScanner = null;
let activeQrContent = null;

document.getElementById('start-qr-camera').addEventListener('click', startQrCamera);
document.getElementById('stop-qr-camera').addEventListener('click', stopQrCamera);
document.getElementById('qr-image-file').addEventListener('change', scanQrImageFile);
document.getElementById('qr-lookup-form').addEventListener('submit', async event => {
  event.preventDefault();
  await lookupQrTicket(qrContentInput.value.trim());
});
qrPaymentForm.addEventListener('submit', submitQrPayment);
window.addEventListener('beforeunload', stopQrCamera);

async function startQrCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    qrScanMessage.textContent = 'Kamera perlu akses melalui HTTPS atau localhost. Pilih gambar QR atau tempel isi QR sebagai alternatif.';
    return;
  }

  if (!window.QrScanner) {
    qrScanMessage.textContent = 'Modul pemindai QR tidak tersedia. Muat ulang halaman atau pilih gambar QR.';
    return;
  }

  try {
    qrScanner = new QrScanner(qrCamera, result => {
      const qrContent = result.data;
      stopQrCamera();
      qrContentInput.value = qrContent;
      lookupQrTicket(qrContent);
    }, { preferredCamera: 'environment', returnDetailedScanResult: true });
    qrCamera.classList.remove('hidden');
    await qrScanner.start();
    document.getElementById('start-qr-camera').disabled = true;
    document.getElementById('stop-qr-camera').disabled = false;
    qrScanMessage.textContent = 'Arahkan kamera ke QR tiket.';
  } catch (error) {
    stopQrCamera();
    const detail = error && error.message ? error.message : String(error);
    qrScanMessage.textContent = `Kamera tidak dapat dibuka. Izinkan akses kamera dan gunakan HTTPS atau localhost. Detail: ${detail}`;
  }
}

function stopQrCamera() {
  if (qrScanner) {
    qrScanner.destroy();
    qrScanner = null;
  }
  qrCamera.classList.add('hidden');
  document.getElementById('start-qr-camera').disabled = false;
  document.getElementById('stop-qr-camera').disabled = true;
}

async function scanQrImageFile(event) {
  const [file] = event.target.files;
  if (!file) return;

  if (!window.QrScanner) {
    qrScanMessage.textContent = 'Modul pemindai QR tidak tersedia. Muat ulang halaman.';
    return;
  }

  stopQrCamera();
  qrScanMessage.textContent = `Membaca QR dari ${file.name}...`;
  try {
    const scanResult = await QrScanner.scanImage(file, { returnDetailedScanResult: true });
    const qrContent = scanResult.data;
    qrContentInput.value = qrContent;
    await lookupQrTicket(qrContent);
  } catch (error) {
    const detail = error && error.message ? error.message : String(error);
    qrScanMessage.textContent = `QR tidak terbaca dari gambar. Pilih gambar yang lebih jelas dan pastikan QR terlihat utuh. Detail: ${detail}`;
  } finally {
    event.target.value = '';
  }
}

async function lookupQrTicket(qrContent) {
  if (!qrContent) {
    qrScanMessage.textContent = 'Isi QR tiket wajib diisi.';
    return;
  }

  activeQrContent = null;
  qrPaymentForm.hidden = true;
  const lookupButton = document.getElementById('lookup-qr-button');
  lookupButton.disabled = true;
  qrScanMessage.textContent = 'Memeriksa tiket...';
  try {
    const response = await fetch('/api/tickets/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ qrContent })
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.message || 'Tiket tidak valid.');

    activeQrContent = qrContent;
    document.getElementById('qr-ticket-plate').textContent = result.ticket.plateNumber || 'Tidak tersedia';
    document.getElementById('qr-ticket-slot').textContent = result.ticket.slotId;
    document.getElementById('qr-ticket-entry').textContent = new Date(result.ticket.entryTime).toLocaleString('id-ID');
    qrPaymentForm.hidden = false;
    document.getElementById('qr-total-cost').focus();
    qrScanMessage.textContent = 'Tiket valid. Masukkan nominal biaya parkir untuk menyimpan transaksi.';
  } catch (error) {
    qrScanMessage.textContent = error.message;
  } finally {
    lookupButton.disabled = false;
  }
}

async function submitQrPayment(event) {
  event.preventDefault();
  if (!activeQrContent) return;

  const submitButton = document.getElementById('complete-qr-payment');
  submitButton.disabled = true;
  try {
    const response = await fetch('/api/tickets/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        qrContent: activeQrContent,
        totalCost: Number(document.getElementById('qr-total-cost').value)
      })
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.message || 'Transaksi tidak dapat disimpan.');

    addTransactionRow(result.transaction);
    qrPaymentForm.reset();
    qrPaymentForm.hidden = true;
    activeQrContent = null;
    qrScanMessage.textContent = `Transaksi slot ${result.transaction.slotId} berhasil disimpan ke riwayat.`;
  } catch (error) {
    qrScanMessage.textContent = error.message;
  } finally {
    submitButton.disabled = false;
  }
}
