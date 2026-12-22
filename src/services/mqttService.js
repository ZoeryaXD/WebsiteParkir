const mqtt = require('mqtt');
const { parkingSlots, onSave } = require('../data/parkingDatabase');

const TOPIC_SNAPSHOT = 'parkir/state/snapshot';
const TOPIC_SUMMARY = 'parkir/state/summary';
const TOPIC_ACCESS = 'parkir/pintu/akses';
const TOPIC_VEHICLE = 'parkir/pintu/kendaraan';
const NODE_TOPICS = ['A', 'B', 'C', 'D'].map(block => `parkir/node${block}/status`);

let client = null;
let lastSummary = null;

// 0 = kosong bebas, 1 = terisi / sedang menuju slot, 2 = booked (belum sampai gerbang)
function slotCode(slot) {
  if (slot.status === 'TERISI') return 1;
  if (slot.bookedPlate && !slot.bookingDetectedAt) return 2;
  // Sudah diberi karcis atau booking sudah lolos palang tapi belum sampai slot
  if (slot.currentPlate || slot.activeTicketId || slot.bookedPlate) return 1;
  return 0;
}

function buildSnapshot() {
  const slots = Object.fromEntries(parkingSlots.map(slot => [slot.id, slotCode(slot)]));
  const codes = Object.values(slots);
  return {
    slots,
    avail: codes.filter(code => code === 0).length,
    booked: codes.filter(code => code === 2).length
  };
}

function publishSnapshot() {
  if (!client?.connected) return; // dikirim ulang saat tersambung lagi
  client.publish(TOPIC_SNAPSHOT, JSON.stringify(buildSnapshot()), { qos: 1, retain: true });
}

// Perintah palang tidak boleh diantrekan: kalau broker putus, dibuang,
// supaya palang tidak terbuka belakangan saat koneksi pulih.
function publishAccess(payload) {
  if (!client?.connected) {
    console.warn('MQTT offline, perintah palang tidak dikirim:', JSON.stringify(payload));
    return false;
  }
  client.publish(TOPIC_ACCESS, JSON.stringify(payload), { qos: 0, retain: false });
  return true;
}

function handleNodeStatus(topic, data, io) {
  // Diambil di sini untuk menghindari require melingkar
  const { applySensorStatus } = require('../controllers/slotController');
  const block = topic.split('/')[1].slice(-1);

  Object.entries(data?.slots || {}).forEach(([slotId, value]) => {
    const slot = parkingSlots.find(item => item.id === slotId);
    if (!slot || slot.block !== block || (value !== 0 && value !== 1)) {
      console.warn(`MQTT ${topic}: data slot diabaikan (${slotId}=${value})`);
      return;
    }
    applySensorStatus(slot, value === 1 ? 'TERISI' : 'KOSONG', io);
  });
}

function start(io) {
  const url = process.env.MQTT_URL || 'mqtt://127.0.0.1:1883';
  client = mqtt.connect(url, { reconnectPeriod: 2000, queueQoSZero: false });

  client.on('connect', () => {
    console.log(`MQTT tersambung ke ${url}`);
    client.subscribe([...NODE_TOPICS, TOPIC_VEHICLE, TOPIC_SUMMARY], { qos: 1 });
    publishSnapshot();
  });
  client.on('error', error => console.error('MQTT error:', error.code || error.message));
  client.on('offline', () => console.warn('MQTT offline, mencoba lagi...'));

  client.on('message', (topic, message) => {
    try {
      const data = JSON.parse(message.toString());
      if (topic === TOPIC_VEHICLE) {
        if (data?.kendaraan === 'ADA' || data?.kendaraan === 'TIDAK_ADA') {
          console.log(`Kendaraan di pintu: ${data.kendaraan}`);
          io.emit('VEHICLE_PRESENCE', data);
        }
        return;
      }
      if (topic === TOPIC_SUMMARY) {
        lastSummary = data;
        const snap = buildSnapshot();
        if (Number.isInteger(data?.avail) && data.avail !== snap.avail) {
          console.warn(
            `[SYNC] Selisih avail! SistemPusat=${data.avail}, Web=${snap.avail} (cek salah slot / node unknown / timeout in_transit)`
          );
        }
        io.emit('SUMMARY_UPDATE', data);
        return;
      }
      handleNodeStatus(topic, data, io);
    } catch (error) {
      console.error(`MQTT ${topic}: pesan gagal diproses:`, error.message);
    }
  });

  onSave(publishSnapshot);
}

exports.start = start;
exports.buildSnapshot = buildSnapshot;
exports.isConnected = () => Boolean(client?.connected);
exports.getLastSummary = () => lastSummary;
exports.publishGateOpen = (tipe, slot) => publishAccess({ aksi: 'BUKA', tipe, slot });
exports.publishGateDenied = alasan => publishAccess({ aksi: 'TOLAK', alasan });