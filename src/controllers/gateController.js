const { parkingSlots, saveDatabase } = require('../data/parkingDatabase');
const bookingController = require('./bookingController');
const ticketController = require('./ticketController');
const mqttService = require('../services/mqttService');

exports.checkGateAccess = async (req, res) => {
  const { plateNumber } = req.body;
  const io = req.app.get('socketio');
  bookingController.expireExpiredBookings(io);

  if (typeof plateNumber !== 'string' || !plateNumber.trim()) {
    return res.status(400).json({
      success: false,
      message: 'plateNumber wajib diisi sebagai teks'
    });
  }

  const normalizedPlate = bookingController.normalizePlate(plateNumber);
  const bookedSlot = parkingSlots.find(
    slot => slot.bookedPlate && bookingController.normalizePlate(slot.bookedPlate) === normalizedPlate
  );

  const availableSlots = parkingSlots.filter(
    slot => slot.status === 'KOSONG' && !slot.bookedPlate && !slot.currentPlate && !slot.activeTicketId
  );

  if (bookedSlot) {
    if (bookedSlot.status !== 'KOSONG' || bookedSlot.bookingDetectedAt) {
      mqttService.publishGateDenied('BOOKING_TIDAK_VALID');
      return res.status(409).json({
        success: false,
        access: 'DENIED',
        message: 'Booking untuk plat ini sudah digunakan atau slot sudah terisi.',
        gateOpen: false,
        printTicket: false,
        commands: { openGate: false, printTicket: false }
      });
    }

    const bookingTicket = ticketController.getTicketByBookingId(bookedSlot.bookingId);
    if (!bookingTicket || bookingTicket.status !== 'ACTIVE') {
      mqttService.publishGateDenied('BOOKING_TIDAK_VALID');
      return res.status(409).json({ success: false, message: 'Tiket booking tidak aktif.' });
    }

    bookingController.markBookingDetected(bookedSlot, 'GATE', io);
    bookedSlot.currentPlate = bookedSlot.bookedPlate;
    bookedSlot.entryTime = new Date();
    saveDatabase();
    io.emit('SLOT_UPDATE', parkingSlots);
    mqttService.publishGateOpen('BOOKING', bookedSlot.id);
    return res.json({
      success: true,
      access: 'GRANTED',
      type: 'BOOKING',
      allocatedSlot: bookedSlot.id,
      bookingExpiresAt: bookedSlot.bookingExpiresAt,
      ticket: await ticketController.createTicketPresentation(bookingTicket),
      message: `Plat booking valid di palang. Silakan menuju Slot ${bookedSlot.id}`,
      gateOpen: true,
      printTicket: false,
      commands: { openGate: true, printTicket: false }
    });
  }

  const allocatedSlot = availableSlots[0];
  if (!allocatedSlot) {
    mqttService.publishGateDenied('PENUH');
    return res.status(409).json({
      success: false,
      access: 'DENIED',
      message: 'Tidak ada slot parkir yang tersedia.',
      gateOpen: false,
      printTicket: false,
      commands: { openGate: false, printTicket: false }
    });
  }

  const ticket = ticketController.createTicket({
    type: 'REGULAR',
    slot: allocatedSlot,
    plateNumber: plateNumber.trim().toUpperCase()
  });
  allocatedSlot.currentPlate = ticket.plateNumber;
  allocatedSlot.entryTime = new Date(ticket.printedAt);
  const ticketPresentation = await ticketController.createTicketPresentation(ticket);
  saveDatabase();
  io.emit('SLOT_UPDATE', parkingSlots);
  mqttService.publishGateOpen('TIKET', allocatedSlot.id);

  return res.json({
    success: true,
    access: 'GRANTED',
    type: 'REGULAR_TICKET',
    allocatedSlot: allocatedSlot.id,
    ticket: ticketPresentation,
    message: 'Tidak ada booking aktif untuk plat ini. Karcis fisik dicetak; silakan masuk.',
    gateOpen: true,
    printTicket: true,
    commands: { openGate: true, printTicket: true }
  });
};