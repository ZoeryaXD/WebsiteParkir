const fs = require('node:fs');
const path = require('node:path');

const databasePath = path.join(__dirname, 'parking-data.json');

function createSlot(id) {
  return {
    id,
    block: id[0],
    category: 'REGULAR',
    status: 'KOSONG',
    bookedPlate: null,
    currentPlate: null,
    entryTime: null,
    activeTicketId: null,
    bookingId: null,
    bookingCreatedAt: null,
    bookingExpiresAt: null,
    bookingDetectedAt: null,
    bookingStatus: null
  };
}

function createInitialDatabase() {
  return {
    parkingSlots: [
      ...['A', 'B', 'C', 'D'].flatMap(block =>
        [1, 2, 3].map(number => createSlot(`${block}${number}`))
      )
    ],
    tickets: [],
    transactionLogs: [],
    alarmLogs: []
  };
}

function writeDatabase(database) {
  const temporaryPath = `${databasePath}.tmp`;
  fs.writeFileSync(temporaryPath, `${JSON.stringify(database, null, 2)}\n`, 'utf8');
  fs.renameSync(temporaryPath, databasePath);
}

function readDatabase() {
  let contents;
  try {
    contents = fs.readFileSync(databasePath, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') {
      throw new Error(`Database tidak dapat dibaca (${databasePath}): ${error.message}`);
    }

    const initialDatabase = createInitialDatabase();
    writeDatabase(initialDatabase);
    return initialDatabase;
  }

  let database;
  try {
    database = JSON.parse(contents);
  } catch (error) {
    throw new Error(`Format JSON database tidak valid (${databasePath}): ${error.message}`);
  }

  if (
    !database ||
    !Array.isArray(database.parkingSlots) ||
    !Array.isArray(database.transactionLogs) ||
    !Array.isArray(database.alarmLogs)
  ) {
    throw new Error(`Struktur database tidak valid (${databasePath}).`);
  }

  database.tickets ||= [];
  const expectedSlotIds = ['A', 'B', 'C', 'D'].flatMap(block =>
    [1, 2, 3].map(number => `${block}${number}`)
  );
  const slotFields = [
    'status',
    'bookedPlate',
    'currentPlate',
    'entryTime',
    'activeTicketId',
    'bookingId',
    'bookingCreatedAt',
    'bookingExpiresAt',
    'bookingDetectedAt',
    'bookingStatus'
  ];
  const needsMigration = database.parkingSlots.length !== expectedSlotIds.length ||
    expectedSlotIds.some(id => {
      const slot = database.parkingSlots.find(item => item.id === id);
      return !slot || slot.block !== id[0] || slot.category !== 'REGULAR' ||
        slotFields.some(field => !Object.hasOwn(slot, field));
    });
  const existingSlots = new Map(database.parkingSlots.map(slot => [slot.id, slot]));
  database.parkingSlots = expectedSlotIds.map(id => {
    const block = id[0];
    const slot = existingSlots.get(id) || createSlot(id);
    slot.block = block;
    slot.category = 'REGULAR';
    for (const field of slotFields) {
      if (!Object.hasOwn(slot, field)) {
        slot[field] = field === 'status' ? 'KOSONG' : null;
      }
    }
    return slot;
  });
  if (needsMigration) writeDatabase(database);
  return database;
}

const database = readDatabase();
const { parkingSlots, tickets, transactionLogs, alarmLogs } = database;

const saveListeners = [];

function saveDatabase() {
  writeDatabase({ parkingSlots, tickets, transactionLogs, alarmLogs });
  saveListeners.forEach(listener => listener());
}

function onSave(listener) {
  saveListeners.push(listener);
}

module.exports = { parkingSlots, tickets, transactionLogs, alarmLogs, saveDatabase, onSave };