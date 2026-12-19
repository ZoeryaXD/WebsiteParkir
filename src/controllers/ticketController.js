const { randomUUID } = require('node:crypto');
const QRCode = require('qrcode');
const { parkingSlots, tickets, transactionLogs, saveDatabase } = require('../data/parkingDatabase');

function createTicket({ type, slot, plateNumber, bookingId = null, printedAt = new Date().toISOString() }) {
  const ticketId = randomUUID();
  const qrContent = JSON.stringify({ version: 1, ticketId, printedAt, type });
  const ticket = {
    id: ticketId,
    type,
    slotId: slot.id,
    plateNumber,
    bookingId,
    printedAt,
    qrContent,
    status: 'ACTIVE',
    scannedAt: null
  };

  tickets.unshift(ticket);
  slot.activeTicketId = ticket.id;
  return ticket;
}

async function createTicketPresentation(ticket) {
  return {
    id: ticket.id,
    type: ticket.type,
    slotId: ticket.slotId,
    plateNumber: ticket.plateNumber,
    printedAt: ticket.printedAt,
    status: ticket.status,
    qrContent: ticket.qrContent,
    qrImageDataUrl: await QRCode.toDataURL(ticket.qrContent, { errorCorrectionLevel: 'M', margin: 2 }),
    qrImageUrl: `/api/tickets/${ticket.id}/qr.png`
  };
}

function getActiveTicket(id) {
  return tickets.find(ticket => ticket.id === id && ticket.status === 'ACTIVE');
}

function completeTicket(ticket, slot, scannedAt = new Date(), totalCost) {
  if (!ticket || ticket.status !== 'ACTIVE') return null;

  const exitTime = scannedAt instanceof Date ? scannedAt : new Date(scannedAt);
  const entryTime = new Date(slot.entryTime || ticket.printedAt);
  if (!Number.isFinite(entryTime.getTime()) || !Number.isFinite(exitTime.getTime()) || exitTime.getTime() < entryTime.getTime()) {
    throw new Error('Waktu tiket tidak valid untuk menghitung durasi parkir.');
  }

  const durationMinutes = Math.max(1, Math.ceil((exitTime.getTime() - entryTime.getTime()) / 60000));
  let finalCost;
  if (totalCost !== undefined) {
    finalCost = totalCost;
    if (!Number.isSafeInteger(finalCost) || finalCost < 0) {
      throw new Error('Nominal biaya harus berupa bilangan bulat nol atau lebih.');
    }
  } else {
    const hourlyRate = Number.parseInt(process.env.TARIF_PER_JAM || '3000', 10);
    if (!Number.isFinite(hourlyRate) || hourlyRate < 0) {
      throw new Error('TARIF_PER_JAM harus berupa angka nol atau lebih.');
    }
    finalCost = Math.ceil(durationMinutes / 60) * hourlyRate;
  }

  ticket.status = 'SCANNED';
  ticket.scannedAt = exitTime.toISOString();
  slot.status = 'KOSONG';
  slot.currentPlate = null;
  slot.entryTime = null;
  slot.activeTicketId = null;

  if (ticket.type === 'BOOKING') {
    require('./bookingController').releaseBooking(slot);
  }

  const log = {
    id: randomUUID(),
    ticketId: ticket.id,
    slotId: slot.id,
    plate: ticket.plateNumber || 'Anonim (Karcis)',
    entryTime: entryTime.toISOString(),
    exitTime: ticket.scannedAt,
    durationMinutes,
    totalCost: finalCost
  };
  transactionLogs.unshift(log);
  saveDatabase();
  return log;
}

exports.createTicket = createTicket;
exports.createTicketPresentation = createTicketPresentation;
exports.getTicket = id => tickets.find(ticket => ticket.id === id);
exports.getTicketByBookingId = id => tickets.find(ticket => ticket.bookingId === id);
exports.getActiveTicket = getActiveTicket;
exports.completeTicket = completeTicket;
exports.getTicketQrImage = async (req, res) => {
  const ticket = exports.getTicket(req.params.ticketId);
  if (!ticket) return res.status(404).json({ success: false, message: 'Tiket tidak ditemukan.' });

  const image = await QRCode.toBuffer(ticket.qrContent, { type: 'png', errorCorrectionLevel: 'M', margin: 2 });
  return res.type('png').send(image);
};

function findTicketForQr(qrContent) {
  if (typeof qrContent !== 'string' || !qrContent.trim()) {
    return { error: 'qrContent wajib diisi.', status: 400 };
  }

  let qrData;
  try {
    qrData = JSON.parse(qrContent);
  } catch {
    return { error: 'Format QR tiket tidak valid.', status: 400 };
  }

  if (!qrData || typeof qrData !== 'object' || qrData.version !== 1 || typeof qrData.ticketId !== 'string') {
    return { error: 'Data QR tiket tidak valid.', status: 400 };
  }

  const ticket = exports.getTicket(qrData.ticketId);
  if (!ticket || ticket.qrContent !== qrContent) {
    return { error: 'Tiket tidak ditemukan atau QR tidak cocok.', status: 404 };
  }
  if (ticket.status !== 'ACTIVE') {
    return { error: 'Tiket sudah pernah dipindai atau tidak aktif.', status: 409 };
  }

  const slot = parkingSlots.find(item => item.id === ticket.slotId);
  if (!slot || slot.activeTicketId !== ticket.id) {
    return { error: 'Tiket tidak lagi terhubung ke sesi parkir aktif.', status: 409 };
  }
  if (ticket.type === 'BOOKING' && !slot.bookingDetectedAt) {
    return { error: 'Kendaraan booking belum terdeteksi masuk.', status: 409 };
  }

  return { ticket, slot };
}

exports.lookupTicketQr = (req, res) => {
  const result = findTicketForQr(req.body.qrContent);
  if (result.error) {
    return res.status(result.status).json({ success: false, message: result.error });
  }

  const { ticket, slot } = result;
  return res.json({
    success: true,
    ticket: {
      id: ticket.id,
      type: ticket.type,
      slotId: ticket.slotId,
      plateNumber: ticket.plateNumber,
      entryTime: slot.entryTime || ticket.printedAt
    }
  });
};

exports.scanTicket = async (req, res) => {
  const { qrContent, totalCost } = req.body;
  if (!Number.isSafeInteger(totalCost) || totalCost < 0) {
    return res.status(400).json({
      success: false,
      message: 'totalCost wajib berupa nominal bilangan bulat nol atau lebih.'
    });
  }

  const result = findTicketForQr(qrContent);
  if (result.error) {
    return res.status(result.status).json({ success: false, message: result.error });
  }

  const transaction = completeTicket(result.ticket, result.slot, new Date(), totalCost);
  const io = req.app.get('socketio');
  io.emit('TRANSACTION_COMPLETED', transaction);
  io.emit('SLOT_UPDATE', parkingSlots);
  return res.json({ success: true, transaction, message: 'Tiket berhasil dipindai dan transaksi selesai.' });
};
