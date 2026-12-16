const { randomUUID } = require('node:crypto');
const { parkingSlots, transactionLogs, saveDatabase } = require('../data/parkingDatabase');
const bookingController = require('./bookingController');
const ticketController = require('./ticketController');

// 1. Update dari Sensor IR
exports.updateIRSensor = (req, res) => {
  const { slotId, status } = req.body; 
  const io = req.app.get('socketio');
  const slot = parkingSlots.find(s => s.id === slotId);

  if (!slot) return res.status(404).json({ message: 'Slot tidak ditemukan' });

  const wasOccupied = slot.status === 'TERISI';
  let completedTransaction = null;
  slot.status = status;

  if (status === 'TERISI') {
    if (!wasOccupied || !slot.entryTime) {
      slot.entryTime = new Date();
    }

  } else if (status === 'KOSONG') {
    const hasParkingSession = wasOccupied || slot.currentPlate || slot.entryTime || slot.bookingDetectedAt;

    if (hasParkingSession) {
      const activeTicket = ticketController.getActiveTicket(slot.activeTicketId);
      if (activeTicket) {
        completedTransaction = ticketController.completeTicket(activeTicket, slot);
      } else {
        let durationMinutes = 1;
        let totalCost = parseInt(process.env.TARIF_PER_JAM || 3000);

        if (slot.entryTime) {
          const exitTime = new Date();
          const diffMs = exitTime - new Date(slot.entryTime);
          durationMinutes = Math.max(1, Math.ceil(diffMs / (1000 * 60)));
          totalCost = Math.ceil(durationMinutes / 60) * totalCost;
        }

        completedTransaction = {
          id: randomUUID(),
          slotId: slot.id,
          plate: slot.currentPlate || slot.bookedPlate || 'Anonim (Karcis)',
          entryTime: slot.entryTime,
          exitTime: new Date(),
          durationMinutes,
          totalCost
        };
        transactionLogs.unshift(completedTransaction);
        slot.currentPlate = null;
        slot.entryTime = null;
        slot.activeTicketId = null;
        if (slot.bookingId) {
          bookingController.releaseBooking(slot);
        }
      }
    }
  }

  saveDatabase();
  if (completedTransaction) io.emit('TRANSACTION_COMPLETED', completedTransaction);
  io.emit('SLOT_UPDATE', parkingSlots);
  res.json({ success: true, slot });
};
