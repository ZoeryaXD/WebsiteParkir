const { randomUUID } = require('node:crypto');
const { parkingSlots, transactionLogs, saveDatabase } = require('../data/parkingDatabase');
const ticketController = require('./ticketController');

// Satu pintu untuk hasil sensor IR, baik dari MQTT maupun simulator web.
// Sesi parkir hanya ditutup saat sensor BERUBAH dari TERISI ke KOSONG.
function applySensorStatus(slot, status, io) {
  if (slot.status === status) return false;
  slot.status = status;
  let completedTransaction = null;

  // Booking yang belum divalidasi di palang tidak boleh ditutup oleh sensor.
  const waitingAtGate = slot.bookingId && !slot.bookingDetectedAt;

  if (status === 'TERISI') {
    slot.entryTime ||= new Date();
  } else if (slot.awaitingClear) {
    slot.awaitingClear = false;
    if (!slot.activeTicketId) slot.entryTime = null;
  } else if (waitingAtGate) {
    slot.entryTime = null;
  } else {
    const activeTicket = ticketController.getActiveTicket(slot.activeTicketId);
    if (activeTicket) {
      completedTransaction = ticketController.completeTicket(activeTicket, slot);
    } else if (slot.entryTime || slot.currentPlate) {
      // Mobil tanpa tiket
      const exitTime = new Date();
      const entryTime = slot.entryTime || exitTime;
      const durationMinutes = Math.max(1, Math.ceil((exitTime - new Date(entryTime)) / 60000));
      const hourlyRate = Number.parseInt(process.env.TARIF_PER_JAM || '3000', 10);
      completedTransaction = {
        id: randomUUID(),
        slotId: slot.id,
        plate: slot.currentPlate || 'Anonim (Karcis)',
        entryTime,
        exitTime,
        durationMinutes,
        totalCost: Math.ceil(durationMinutes / 60) * hourlyRate
      };
      transactionLogs.unshift(completedTransaction);
      slot.currentPlate = null;
      slot.entryTime = null;
      slot.activeTicketId = null;
    }
  }

  saveDatabase();
  if (completedTransaction) io?.emit('TRANSACTION_COMPLETED', completedTransaction);
  io?.emit('SLOT_UPDATE', parkingSlots);
  return true;
}

exports.applySensorStatus = applySensorStatus;

// Simulator sensor IR dari dashboard
exports.updateIRSensor = (req, res) => {
  const { slotId, status } = req.body;
  const slot = parkingSlots.find(s => s.id === slotId);

  if (!slot) return res.status(404).json({ message: 'Slot tidak ditemukan' });
  if (status !== 'TERISI' && status !== 'KOSONG') {
    return res.status(400).json({ message: 'status harus TERISI atau KOSONG' });
  }

  applySensorStatus(slot, status, req.app.get('socketio'));
  res.json({ success: true, slot });
};
