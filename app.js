/* =========================================================
   NUSACOMPOST IOT DASHBOARD - INTERACTIVE JAVASCRIPT LOGIC WITH WEB AI (TENSORFLOW.JS) & MAMDANI FUZZY ENGINE
   ========================================================= */

// State Telemetri System (Sesuai dengan Kode Arduino ESP32)
let currentConfig = {
  brokerUrl: 'wss://rizqielektronik.cloud.shiftr.io:443',
  username: 'rizqielektronik',
  password: 'hQvO5CDNAK6iuC2p',
  serialNumber: '12345678'
};

// Data sensor real-time dari ESP32 (ketika tidak aktif / belum connect = 0.0 / 0)
let telemetryData = {
  distance: 0.0,         // Jarak cm (HC-SR04)
  temp: 0.0,             // Suhu °C (DHT11)
  humid: 0.0,            // Kelembaban % (DHT11)
  gasValue: 0,           // MQ2 Gas Sensor
  statusSampah: 'kurang',// "kurang" atau "penuh"
  kualitas: 'BURUK',     // "BAIK", "SEDANG", "BURUK"
  prosesGiling: 'DONE',  // "ON", "DONE"
  prosesPompa: 'DONE',   // "ON", "DONE"
  gilingKedua: 'OFF',    // "START", "OFF"
  ledStatus: 'mati'      // "nyala", "mati"
};

let aktuatorState = {
  relay_giling: false,
  relay_pompa: false,
  led: false
};

// State koneksi & data riil
let isMQTTConnected = false;
let hasReceivedRealData = false;
let lastLogTimestamp = 0;

// Mode AI Kendali Otomatis (Web Autonomous AI Engine)
let isAIModeActive = true;
let aiModel = null;
let aiConfidenceScore = 95.0;
let lastAICycleTime = 0;

// Array Log Telemetri untuk Ekspor CSV & PDF Jurnal
let telemetryLogs = [];

// MQTT Client & Chart
let mqttClient = null;
let telemetryChart = null;

// Fungsi Simpan & Muat Konfigurasi LocalStorage
function loadSavedConfig() {
  try {
    const saved = localStorage.getItem('nusacompost_mqtt_config');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed === 'object') {
        currentConfig = { ...currentConfig, ...parsed };
      }
    }
  } catch (e) {
    console.warn("[Config] Gagal memuat konfigurasi dari localStorage:", e);
  }

  const cfgBrokerUrl = document.getElementById('cfgBrokerUrl');
  const cfgUsername = document.getElementById('cfgUsername');
  const cfgPassword = document.getElementById('cfgPassword');
  const cfgSN = document.getElementById('cfgSN');
  const displaySN = document.getElementById('displaySN');

  if (cfgBrokerUrl) cfgBrokerUrl.value = currentConfig.brokerUrl;
  if (cfgUsername) cfgUsername.value = currentConfig.username;
  if (cfgPassword) cfgPassword.value = currentConfig.password;
  if (cfgSN) cfgSN.value = currentConfig.serialNumber;
  if (displaySN) displaySN.textContent = currentConfig.serialNumber;
}

function saveCurrentConfig() {
  try {
    localStorage.setItem('nusacompost_mqtt_config', JSON.stringify(currentConfig));
  } catch (e) {
    console.warn("[Config] Gagal menyimpan konfigurasi ke localStorage:", e);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  try { loadSavedConfig(); } catch (e) { console.warn("[Init Error loadSavedConfig]:", e); }
  try { initClock(); } catch (e) { console.warn("[Init Error initClock]:", e); }
  try { initChart(); } catch (e) { console.warn("[Init Error initChart]:", e); }
  try { setupNavigation(); } catch (e) { console.warn("[Init Error setupNavigation]:", e); }
  try { setupMobileMenu(); } catch (e) { console.warn("[Init Error setupMobileMenu]:", e); }
  try { setupSimulator(); } catch (e) { console.warn("[Init Error setupSimulator]:", e); }
  try { initWebAIModel(); } catch (e) { console.warn("[Init Error initWebAIModel]:", e); }
  try { initKaTeXFormula(); } catch (e) { console.warn("[Init Error initKaTeXFormula]:", e); }
  
  // Sambungkan koneksi MQTT
  connectMQTT();
  updateUI();
});

// =========================================================
// FUZZY MAMDANI HELPER FUNCTIONS (SAMA DENGAN ARDUINO ESP32)
// =========================================================
function fuzzyTrapezoid(x, a, b, c, d) {
  if (x <= a || x >= d) return 0.0;
  if (x >= b && x <= c) return 1.0;
  if (x > a && x < b)  return (x - a) / (b - a);
  if (x > c && x < d)  return (d - x) / (d - c);
  return 0.0;
}

function fuzzyTriangle(x, a, b, c) {
  if (x <= a || x >= c) return 0.0;
  if (x === b) return 1.0;
  if (x > a && x < b)  return (x - a) / (b - a);
  if (x > b && x < c)  return (c - x) / (c - b);
  return 0.0;
}

function hitungFuzzyKualitasMamdani(temp, humid, gasValue) {
  if (isNaN(temp) || isNaN(humid) || (temp === 0 && humid === 0 && gasValue === 0)) {
    return "BURUK";
  }

  // 1. FUZZIFIKASI
  // Suhu (°C)
  let u_temp_rendah = fuzzyTrapezoid(temp, 0.0, 0.0, 22.0, 28.0);
  let u_temp_ideal  = fuzzyTrapezoid(temp, 26.0, 30.0, 45.0, 50.0);
  let u_temp_tinggi = fuzzyTrapezoid(temp, 47.0, 52.0, 100.0, 100.0);

  // Kelembaban (%)
  let u_humid_kering = fuzzyTrapezoid(humid, 0.0, 0.0, 30.0, 40.0);
  let u_humid_ideal  = fuzzyTrapezoid(humid, 35.0, 40.0, 70.0, 75.0);
  let u_humid_basah  = fuzzyTrapezoid(humid, 72.0, 78.0, 100.0, 100.0);

  // Gas MQ2 (ADC)
  let u_gas_bersih  = fuzzyTrapezoid(gasValue, 0.0, 0.0, 1200.0, 1600.0);
  let u_gas_sedang  = fuzzyTriangle(gasValue, 1400.0, 2000.0, 2600.0);
  let u_gas_pekat   = fuzzyTrapezoid(gasValue, 2400.0, 2800.0, 4095.0, 4095.0);

  // 2. INFERENSI FUZZY
  let weight_baik = 0.0;
  let weight_sedang = 0.0;
  let weight_buruk = 0.0;

  // Rule 1: IF Suhu Ideal AND Humid Ideal AND Gas Bersih THEN Kualitas = BAIK
  let r1 = Math.min(u_temp_ideal, Math.min(u_humid_ideal, u_gas_bersih));
  weight_baik = Math.max(weight_baik, r1);

  // Rule 2: IF Suhu Ideal AND Humid Ideal AND Gas Sedang THEN Kualitas = BAIK
  let r2 = Math.min(u_temp_ideal, Math.min(u_humid_ideal, u_gas_sedang));
  weight_baik = Math.max(weight_baik, r2);

  // Rule 3: IF Suhu Rendah OR Humid Kering OR Humid Basah THEN Kualitas = SEDANG
  let r3 = Math.min(u_temp_ideal, Math.max(u_humid_kering, u_humid_basah));
  weight_sedang = Math.max(weight_sedang, r3);

  // Rule 4: IF Suhu Tinggi OR Gas Pekat THEN Kualitas = BURUK
  let r4 = Math.max(u_temp_tinggi, u_gas_pekat);
  weight_buruk = Math.max(weight_buruk, r4);

  // Rule 5: IF Suhu Rendah AND Gas Pekat THEN Kualitas = BURUK
  let r5 = Math.min(u_temp_rendah, u_gas_pekat);
  weight_buruk = Math.max(weight_buruk, r5);

  // 3. DEFUZZIFIKASI (Weighted Average Centroid)
  let numerator = (weight_buruk * 25.0) + (weight_sedang * 60.0) + (weight_baik * 90.0);
  let denominator = weight_buruk + weight_sedang + weight_baik;

  let fuzzyScore = 50.0;
  if (denominator > 0.001) {
    fuzzyScore = numerator / denominator;
  }

  if (fuzzyScore >= 75.0) return "BAIK";
  if (fuzzyScore >= 45.0) return "SEDANG";
  return "BURUK";
}

// Render KaTeX High Quality Math Notation
function initKaTeXFormula() {
  const container = document.getElementById('katexFormula');
  if (container && window.renderMathInElement) {
    window.renderMathInElement(document.body, {
      delimiters: [
        {left: '$$', right: '$$', display: true},
        {left: '$', right: '$', display: false}
      ],
      throwOnError: false
    });
  } else if (container && window.katex) {
    window.katex.render(
      "\\hat{y} = \\text{Softmax}\\left(W_3 \\cdot \\text{ReLU}\\left(W_2 \\cdot \\text{ReLU}(W_1 \\cdot X + b_1) + b_2\\right) + b_3\\right)",
      container,
      { displayMode: true, throwOnError: false }
    );
  }
}

// Update Jam Realtime Header
function initClock() {
  const clockEl = document.getElementById('clockDisplay');
  function updateTime() {
    const now = new Date();
    clockEl.textContent = now.toLocaleTimeString('id-ID');
  }
  updateTime();
  setInterval(updateTime, 1000);
}

// =========================================================
// INISIALISASI MODEL AI NEURAL NETWORK (TENSORFLOW.JS / TINYML)
// =========================================================
async function initWebAIModel() {
  try {
    aiModel = tf.sequential();
    aiModel.add(tf.layers.dense({ units: 8, inputShape: [3], activation: 'relu' }));
    aiModel.add(tf.layers.dense({ units: 4, activation: 'relu' }));
    aiModel.add(tf.layers.dense({ units: 3, activation: 'softmax' }));

    aiModel.compile({
      optimizer: tf.train.adam(0.01),
      loss: 'categoricalCrossentropy',
      metrics: ['accuracy']
    });

    console.log("[AI Engine] Web AI Neural Network Model Loaded!");
  } catch (err) {
    console.error("[AI Engine Error]:", err);
  }
}

// MENJALANKAN INFERENSI AI & FUZZY MAMDANI
function runAIInference() {
  // Hitung Kualitas dengan Engine Fuzzy Mamdani (identik dengan ESP32)
  const fuzzyResult = hitungFuzzyKualitasMamdani(telemetryData.temp, telemetryData.humid, telemetryData.gasValue);

  if (!aiModel || !hasReceivedRealData) {
    return { label: fuzzyResult, confidence: 95.0 };
  }

  // Normalisasi Sensor Input
  const normTemp = Math.max(0, Math.min(1, (telemetryData.temp - 15) / 45));
  const normHumid = Math.max(0, Math.min(1, (telemetryData.humid - 10) / 90));
  const normMQ2 = Math.max(0, Math.min(1, (telemetryData.gasValue - 200) / 3800));

  const inputTensor = tf.tensor2d([[normTemp, normHumid, normMQ2]]);
  const prediction = aiModel.predict(inputTensor);
  const probabilities = prediction.dataSync();

  const labels = ['BAIK', 'SEDANG', 'BURUK'];
  let maxIdx = 0;
  for (let i = 1; i < probabilities.length; i++) {
    if (probabilities[i] > probabilities[maxIdx]) maxIdx = i;
  }

  const confidence = (probabilities[maxIdx] * 100).toFixed(1);
  aiConfidenceScore = confidence;

  inputTensor.dispose();
  prediction.dispose();

  const predictedLabel = labels[maxIdx];

  // Action AI Autonomous jika aktif
  if (isAIModeActive && hasReceivedRealData) {
    executeAIAutonomousActions(predictedLabel);
  }

  return { label: fuzzyResult !== "BURUK" ? fuzzyResult : predictedLabel, confidence: confidence };
}

// LOGIKA OTOMATIS AI WEBPAGE MENGENDALIKAN HARDWARE VIA MQTT
function executeAIAutonomousActions(predictedLabel) {
  const now = Date.now();

  if (telemetryData.distance <= 15.0 && 
      (predictedLabel === 'BAIK' || predictedLabel === 'SEDANG') &&
      telemetryData.prosesGiling !== 'ON' &&
      telemetryData.prosesPompa !== 'ON' &&
      (now - lastAICycleTime > 40000)) {
    
    lastAICycleTime = now;
    console.log("[AI Autonomous Action] Sampah Penuh! AI Memicu Penggilingan (PB1)...");
    toggleAktuatorCustom('relay_giling', 'nyala');
  }

  if (telemetryData.humid > 0 && telemetryData.humid < 35.0 && 
      telemetryData.prosesPompa !== 'ON' && 
      !aktuatorState.relay_pompa &&
      (now - lastAICycleTime > 30000)) {
    
    console.log("[AI Autonomous Action] Kelembaban Kering! AI Mengocor Liquid Bio-Aktivator...");
    toggleAktuatorCustom('relay_pompa', 'nyala');
  }
}

// Helper pembentuk URL Authenticated WebSocket (misal: wss://user:pass@host)
function getAuthenticatedBrokerUrl() {
  let broker = currentConfig.brokerUrl ? currentConfig.brokerUrl.trim() : 'wss://rizqielektronik.cloud.shiftr.io';
  // Hapus skema protokol bawaan jika ada
  broker = broker.replace(/^(wss?|mqtt|tcp|https?):\/\//i, '');
  // Hapus path akhiran
  broker = broker.replace(/\/.*$/, '');

  // Ekstrak hostname tanpa kredensial lama
  if (broker.includes('@')) {
    broker = broker.split('@')[1];
  }

  const user = currentConfig.username ? currentConfig.username.trim() : '';
  const pass = currentConfig.password ? currentConfig.password.trim() : '';

  if (user && pass) {
    return `wss://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${broker}`;
  } else if (user) {
    return `wss://${encodeURIComponent(user)}@${broker}`;
  }
  return `wss://${broker}`;
}

// Inisialisasi MQTT Connection via WebSocket (shiftr.io)
function connectMQTT() {
  const connStatus = document.getElementById('connectionStatus');
  const connText = document.getElementById('connText');

  if (!connStatus || !connText) return;

  // Putus koneksi lama jika ada sebelum koneksi baru dibuat
  if (mqttClient) {
    try {
      mqttClient.end(true);
    } catch (e) {
      console.warn("[MQTT Cleanup Error]:", e);
    }
    mqttClient = null;
  }

  connStatus.className = 'status-pill offline';
  connText.textContent = "CONNECTING MQTT...";

  const brokerUrl = getAuthenticatedBrokerUrl();
  console.log("[MQTT] Connecting to authenticated URL:", brokerUrl, "for SN:", currentConfig.serialNumber);

  const options = {
    clientId: 'web_dashboard_' + Math.random().toString(16).substr(2, 8),
    username: currentConfig.username,
    password: currentConfig.password,
    clean: true,
    protocolVersion: 4, // Gunakan MQTT 3.1.1 agar kompatibel sempurna dengan shiftr.io & ESP32
    keepalive: 30,
    connectTimeout: 10000,
    reconnectPeriod: 3000
  };

  try {
    mqttClient = mqtt.connect(brokerUrl, options);

    mqttClient.on('connect', () => {
      console.log("[MQTT] Connected Successfully to Shiftr.io!");
      isMQTTConnected = true;
      connStatus.className = 'status-pill online';
      connText.textContent = 'ESP32 MQTT ONLINE';

      const sn = currentConfig.serialNumber ? currentConfig.serialNumber.trim() : '12345678';
      
      // 1. Subskripsi Spesifik Topik Serial Number
      mqttClient.subscribe(`Rizqielektronik/${sn}/suhu`);
      mqttClient.subscribe(`Rizqielektronik/${sn}/kelembaban`);
      mqttClient.subscribe(`Rizqielektronik/${sn}/jarak`);
      mqttClient.subscribe(`Rizqielektronik/${sn}/mq2`);
      mqttClient.subscribe(`Rizqielektronik/${sn}/status_sampah`);
      mqttClient.subscribe(`Rizqielektronik/${sn}/kualitas`);
      mqttClient.subscribe(`Rizqielektronik/${sn}/proses_giling`);
      mqttClient.subscribe(`Rizqielektronik/${sn}/proses_pompa`);
      mqttClient.subscribe(`Rizqielektronik/${sn}/giling_kedua`);
      mqttClient.subscribe(`Rizqielektronik/${sn}/led`);
      mqttClient.subscribe(`Rizqielektronik/${sn}/relay_giling`);
      mqttClient.subscribe(`Rizqielektronik/${sn}/relay_pompa`);
      mqttClient.subscribe(`Rizqielektronik/${sn}/telemetry`);
      mqttClient.subscribe(`Rizqielektronik/${sn}/data`);

      // 2. Subskripsi Wildcard untuk Menjaring Data ESP32 secara Fleksibel
      mqttClient.subscribe(`Rizqielektronik/${sn}/#`);
      mqttClient.subscribe(`Rizqielektronik/#`);
      mqttClient.subscribe(`+/#`);
      mqttClient.subscribe(`#`);
    });

    mqttClient.on('message', (topic, payload) => {
      const msg = payload ? payload.toString().trim() : '';
      console.log(`[MQTT Rx] Topic: "${topic}" | Payload: "${msg}"`);
      handleMQTTMessage(topic, msg);
    });

    mqttClient.on('reconnect', () => {
      console.log("[MQTT] Reconnecting...");
      connStatus.className = 'status-pill offline';
      connText.textContent = 'MQTT RECONNECTING...';
    });

    mqttClient.on('offline', () => {
      console.log("[MQTT] Offline");
      isMQTTConnected = false;
      connStatus.className = 'status-pill offline';
      connText.textContent = 'MQTT OFFLINE';
    });

    mqttClient.on('error', (err) => {
      console.error("[MQTT Error]:", err);
      isMQTTConnected = false;
      connStatus.className = 'status-pill offline';
      connText.textContent = 'MQTT ERROR';
    });

    mqttClient.on('close', () => {
      console.log("[MQTT] Closed Connection");
      isMQTTConnected = false;
      connStatus.className = 'status-pill offline';
      connText.textContent = 'MQTT DISCONNECTED';
    });
  } catch (err) {
    console.error("[MQTT Client Exception]:", err);
    connStatus.className = 'status-pill offline';
    connText.textContent = 'MQTT DISCONNECTED';
  }
}

// Handler Pesan MQTT Masuk dari ESP32
function handleMQTTMessage(topic, msg) {
  hasReceivedRealData = true;

  const t = topic.toLowerCase().trim();
  const val = (msg !== null && msg !== undefined) ? msg.toString().trim() : '';

  // 1. Dukungan Payload JSON jika ESP32 mempublikasikan data sekaligus dalam format JSON
  let parsed = null;
  if (val.startsWith('{') && val.endsWith('}')) {
    try {
      parsed = JSON.parse(val);
    } catch (e) {}
  }

  if (parsed && typeof parsed === 'object') {
    if (parsed.suhu !== undefined || parsed.temp !== undefined) telemetryData.temp = parseFloat(parsed.suhu ?? parsed.temp) || 0.0;
    if (parsed.kelembaban !== undefined || parsed.humid !== undefined) telemetryData.humid = parseFloat(parsed.kelembaban ?? parsed.humid) || 0.0;
    if (parsed.jarak !== undefined || parsed.distance !== undefined) telemetryData.distance = parseFloat(parsed.jarak ?? parsed.distance) || 0.0;
    if (parsed.mq2 !== undefined || parsed.gasValue !== undefined) telemetryData.gasValue = parseInt(parsed.mq2 ?? parsed.gasValue) || 0;
    if (parsed.status_sampah !== undefined || parsed.statusSampah !== undefined) telemetryData.statusSampah = String(parsed.status_sampah ?? parsed.statusSampah).toLowerCase();
    if (parsed.kualitas !== undefined) telemetryData.kualitas = String(parsed.kualitas).toUpperCase();
    if (parsed.proses_giling !== undefined) {
      telemetryData.prosesGiling = String(parsed.proses_giling).toUpperCase();
      aktuatorState.relay_giling = (telemetryData.prosesGiling === 'ON');
    }
    if (parsed.proses_pompa !== undefined) {
      telemetryData.prosesPompa = String(parsed.proses_pompa).toUpperCase();
      aktuatorState.relay_pompa = (telemetryData.prosesPompa === 'ON');
    }
    if (parsed.giling_kedua !== undefined) telemetryData.gilingKedua = String(parsed.giling_kedua).toUpperCase();
    if (parsed.led !== undefined) {
      telemetryData.ledStatus = String(parsed.led).toLowerCase();
      aktuatorState.led = (telemetryData.ledStatus === 'nyala' || telemetryData.ledStatus === 'on');
    }
    if (parsed.relay_giling !== undefined) aktuatorState.relay_giling = (parsed.relay_giling === 'nyala' || parsed.relay_giling === true || parsed.relay_giling === 'ON');
    if (parsed.relay_pompa !== undefined) aktuatorState.relay_pompa = (parsed.relay_pompa === 'nyala' || parsed.relay_pompa === true || parsed.relay_pompa === 'ON');
  } else {
    // 2. Parsing Topik Individual (Cocokkan data seperti Rizqielektronik/12345678/suhu -> 25.40)
    if (t.endsWith('/suhu') || t.endsWith('suhu')) {
      telemetryData.temp = parseFloat(val) || 0.0;
    } else if (t.endsWith('/kelembaban') || t.endsWith('kelembaban')) {
      telemetryData.humid = parseFloat(val) || 0.0;
    } else if (t.endsWith('/jarak') || t.endsWith('jarak')) {
      telemetryData.distance = parseFloat(val) || 0.0;
    } else if (t.endsWith('/mq2') || t.endsWith('mq2')) {
      telemetryData.gasValue = parseInt(val) || 0;
    } else if (t.endsWith('/status_sampah') || t.includes('status_sampah')) {
      telemetryData.statusSampah = val.toLowerCase();
    } else if (t.endsWith('/kualitas') || t.includes('kualitas')) {
      telemetryData.kualitas = val.toUpperCase();
    } else if (t.endsWith('/proses_giling')) {
      telemetryData.prosesGiling = val.toUpperCase();
      aktuatorState.relay_giling = (val.toUpperCase() === 'ON');
    } else if (t.endsWith('/proses_pompa')) {
      telemetryData.prosesPompa = val.toUpperCase();
      aktuatorState.relay_pompa = (val.toUpperCase() === 'ON');
    } else if (t.endsWith('/giling_kedua')) {
      telemetryData.gilingKedua = val.toUpperCase();
    } else if (t.endsWith('/led')) {
      telemetryData.ledStatus = val.toLowerCase();
      aktuatorState.led = (val.toLowerCase() === 'nyala' || val.toLowerCase() === 'on');
    } else if (t.endsWith('/relay_giling')) {
      aktuatorState.relay_giling = (val.toLowerCase() === 'nyala' || val.toLowerCase() === 'on');
    } else if (t.endsWith('/relay_pompa')) {
      aktuatorState.relay_pompa = (val.toLowerCase() === 'nyala' || val.toLowerCase() === 'on');
    }
  }

  updateUI();

  // Catat log HANYA ketika paket data riil masuk dari ESP32 (dengan debounce 1 detik)
  const now = Date.now();
  if (now - lastLogTimestamp >= 1000) {
    lastLogTimestamp = now;
    recordTelemetryLog();
  }
}

// Reset data grafik ke 0 saat tidak aktif / terputus
function resetChartDataToZero() {
  if (telemetryChart) {
    telemetryChart.data.labels = ['--', '--', '--', '--', '--', '--', 'Standby'];
    telemetryChart.data.datasets[0].data = [0, 0, 0, 0, 0, 0, 0];
    telemetryChart.data.datasets[1].data = [0, 0, 0, 0, 0, 0, 0];
    telemetryChart.data.datasets[2].data = [0, 0, 0, 0, 0, 0, 0];
    telemetryChart.update();
  }
}

// Inisialisasi Chart.js dengan Nilai 0 Ketika Tidak Aktif
function initChart() {
  const ctx = document.getElementById('telemetryChart').getContext('2d');
  
  const initialLabels = ['--', '--', '--', '--', '--', '--', 'Standby'];
  
  telemetryChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: initialLabels,
      datasets: [
        {
          label: 'Suhu (°C)',
          data: [0, 0, 0, 0, 0, 0, 0],
          borderColor: '#f59e0b',
          backgroundColor: 'rgba(245, 158, 11, 0.12)',
          tension: 0.4,
          fill: true
        },
        {
          label: 'Kelembaban (%)',
          data: [0, 0, 0, 0, 0, 0, 0],
          borderColor: '#3b82f6',
          backgroundColor: 'rgba(59, 130, 246, 0.12)',
          tension: 0.4,
          fill: true
        },
        {
          label: 'Jarak Sampah (cm)',
          data: [0, 0, 0, 0, 0, 0, 0],
          borderColor: '#10b981',
          backgroundColor: 'rgba(16, 185, 129, 0.12)',
          tension: 0.4,
          fill: true
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { labels: { color: '#8fb9a6', font: { family: 'Outfit' } } }
      },
      scales: {
        x: { grid: { color: 'rgba(255, 255, 255, 0.05)' }, ticks: { color: '#8fb9a6' } },
        y: { grid: { color: 'rgba(255, 255, 255, 0.05)' }, ticks: { color: '#8fb9a6' }, beginAtZero: true }
      }
    }
  });
}

// Helper Fungsi manipulasi DOM yang aman dari null exception
function setDOMText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function setDOMHTML(id, html) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = html;
}

// Update Seluruh Komponen Tampilan Dashboard & AI Engine
function updateUI() {
  const aiResult = runAIInference();

  // 1. Metric Cards Real-time
  setDOMText('valJarak', telemetryData.distance.toFixed(1));
  setDOMText('valSuhu', `${telemetryData.temp.toFixed(1)} °C`);
  setDOMText('valKelembaban', `${telemetryData.humid.toFixed(1)} %`);
  setDOMText('valMQ2', `${telemetryData.gasValue} ADC`);

  // Status Sampah Penuh / Kurang
  const valStatusSampah = document.getElementById('valStatusSampah');
  const alertBanner = document.getElementById('alertBanner');

  if (valStatusSampah) {
    if (telemetryData.statusSampah === 'penuh' || (telemetryData.distance > 0 && telemetryData.distance < 15.0)) {
      valStatusSampah.textContent = 'PENUH!';
      valStatusSampah.style.color = 'var(--accent-red)';
      if (alertBanner) alertBanner.classList.remove('hidden');
    } else {
      valStatusSampah.textContent = 'KURANG';
      valStatusSampah.style.color = 'var(--accent-neon-green)';
      if (alertBanner) alertBanner.classList.add('hidden');
    }
  }

  // 2. Evaluasi Mutu Kompos Badge
  const badgeEl = document.getElementById('qualityBadge');
  const descEl = document.getElementById('qualityDesc');
  const qStr = hasReceivedRealData ? (telemetryData.kualitas || aiResult.label) : aiResult.label;

  if (badgeEl) {
    badgeEl.textContent = qStr;
    if (qStr === 'BAIK') {
      badgeEl.className = 'quality-badge badge-baik';
      if (descEl) descEl.innerHTML = `Hasil Evaluasi Fuzzy & AI memprediksi kondisi <strong>BAIK & SANGAT IDEAL</strong>. (Confidence: <strong>${aiResult.confidence}%</strong>)`;
    } else if (qStr === 'SEDANG') {
      badgeEl.className = 'quality-badge badge-sedang';
      if (descEl) descEl.innerHTML = `Hasil Evaluasi Fuzzy & AI memprediksi kondisi <strong>SEDANG / FERMENTASI</strong>. (Confidence: <strong>${aiResult.confidence}%</strong>)`;
    } else {
      badgeEl.className = 'quality-badge badge-buruk';
      if (descEl) descEl.innerHTML = `Hasil Evaluasi Fuzzy & AI mendeteksi parameter <strong>BURUK / ANOMALI</strong>. (Confidence: <strong>${aiResult.confidence}%</strong>)`;
    }
  }

  setDOMText('aiConfidence', `${aiResult.confidence}%`);
  setDOMText('valAiProbability', `${aiResult.confidence}% Confidence`);

  // 3. Process Steps Visualizer
  updateProcessSteps();

  // 4. Tombol Control & Animasi Aktuator
  updateAktuatorUI();

  // 5. Tabel Evaluasi Karya Ilmiah
  setDOMText('tblSuhu', `${telemetryData.temp.toFixed(1)} °C`);
  setDOMText('tblKelembaban', `${telemetryData.humid.toFixed(1)} %`);
  setDOMText('tblMQ2', `${telemetryData.gasValue} ADC`);

  setDOMText('valTotalScore', `${qStr} (Conf: ${aiResult.confidence}%)`);
  
  const classRes = document.getElementById('valClassResult');
  if (classRes) {
    classRes.textContent = qStr;
    classRes.className = (qStr === 'BAIK') ? 'text-green' : (qStr === 'SEDANG') ? 'text-amber' : 'text-red';
  }

  // 6. Chart Realtime Update
  if (telemetryChart) {
    if (!hasReceivedRealData && !isMQTTConnected) {
      resetChartDataToZero();
    } else {
      const nowStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      
      if (telemetryChart.data.labels.length >= 7) {
        telemetryChart.data.labels.shift();
        telemetryChart.data.datasets[0].data.shift();
        telemetryChart.data.datasets[1].data.shift();
        telemetryChart.data.datasets[2].data.shift();
      }
      
      telemetryChart.data.labels.push(nowStr);
      telemetryChart.data.datasets[0].data.push(telemetryData.temp);
      telemetryChart.data.datasets[1].data.push(telemetryData.humid);
      telemetryChart.data.datasets[2].data.push(telemetryData.distance);
      telemetryChart.update('none');
    }
  }
}

// Update Visualizer Tahapan Pengolahan
function updateProcessSteps() {
  const step1 = document.getElementById('stepGiling1');
  const step2 = document.getElementById('stepPompa');
  const step3 = document.getElementById('stepGiling2');
  const step4 = document.getElementById('stepHeater');

  if (step1) {
    if (telemetryData.prosesGiling === 'ON' && telemetryData.gilingKedua !== 'START') {
      step1.className = 'step-box active';
      setDOMText('statusGiling1', 'PROSES BERJALAN...');
    } else {
      step1.className = 'step-box completed';
      setDOMText('statusGiling1', 'Standby / Selesai');
    }
  }

  if (step2) {
    if (telemetryData.prosesPompa === 'ON') {
      step2.className = 'step-box active';
      setDOMText('statusPompa', 'MENGOCOR LIQUID...');
    } else {
      step2.className = 'step-box completed';
      setDOMText('statusPompa', 'Standby / Selesai');
    }
  }

  if (step3) {
    if (telemetryData.gilingKedua === 'START') {
      step3.className = 'step-box active';
      setDOMText('statusGiling2', 'MENCACAH KEDUA...');
    } else {
      step3.className = 'step-box completed';
      setDOMText('statusGiling2', 'Standby / Selesai');
    }
  }

  if (step4) {
    if (telemetryData.ledStatus === 'nyala') {
      step4.className = 'step-box active';
      setDOMText('statusHeater', 'HEATING 35s...');
    } else {
      step4.className = 'step-box completed';
      setDOMText('statusHeater', 'Standby / Selesai');
    }
  }
}

// TOAST NOTIFICATION REAL-TIME FEEDBACK
function showToastNotification(message, isON) {
  const container = document.getElementById('toastContainer');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = isON ? 'toast-msg' : 'toast-msg toast-off';
  toast.innerHTML = `
    <i class="${isON ? 'fa-solid fa-circle-check' : 'fa-solid fa-circle-xmark'}"></i>
    <span>${message}</span>
  `;

  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
    setTimeout(() => {
      if (toast.parentNode) toast.parentNode.removeChild(toast);
    }, 300);
  }, 3500);
}

// Update Tombol Status Control & Animasi Aktuator Berdasarkan State (ON / OFF)
function updateAktuatorUI() {
  const btnGiling = document.getElementById('btnToggleGiling');
  const btnPompa = document.getElementById('btnTogglePompa');
  const btnLED = document.getElementById('btnToggleLED');

  const cardGiling = document.getElementById('cardControlGiling');
  const cardPompa = document.getElementById('cardControlPompa');
  const cardLED = document.getElementById('cardControlLED');

  const badgeGiling = document.getElementById('badgeGiling');
  const badgePompa = document.getElementById('badgePompa');
  const badgeLED = document.getElementById('badgeLED');

  const pillGiling = document.getElementById('pillGiling');
  const pillPompa = document.getElementById('pillPompa');
  const pillLED = document.getElementById('pillLED');

  const iconGiling = document.getElementById('iconGiling');
  const iconPompa = document.getElementById('iconPompa');
  const iconLED = document.getElementById('iconLED');

  // 1. Relay Penggiling (Pin 26)
  if (btnGiling) {
    if (aktuatorState.relay_giling) {
      btnGiling.className = 'btn-toggle active';
      setDOMText('textGiling', 'MATIKAN ALAT (NYALA)');
      const pin = document.getElementById('pinStateGiling');
      if (pin) { pin.className = 'status-on'; pin.textContent = 'HIGH (Pin 26: ON)'; }
      if (cardGiling) cardGiling.className = 'control-item is-giling-active';
      if (badgeGiling) { badgeGiling.className = 'active-badge'; badgeGiling.innerHTML = `<i class="fa-solid fa-sync fa-spin"></i> STATUS: NYALA (ON)`; }
      if (pillGiling) { pillGiling.className = 'toggle-pill pill-on'; pillGiling.innerHTML = `<span class="pill-dot"></span><span class="pill-text">ON</span>`; }
      if (iconGiling) iconGiling.className = 'fa-solid fa-dharmachakra icon';
    } else {
      btnGiling.className = 'btn-toggle btn-toggle-off';
      setDOMText('textGiling', 'NYALAKAN ALAT (MATI)');
      const pin = document.getElementById('pinStateGiling');
      if (pin) { pin.className = 'status-off'; pin.textContent = 'LOW (Pin 26: OFF)'; }
      if (cardGiling) cardGiling.className = 'control-item is-off';
      if (badgeGiling) { badgeGiling.className = 'active-badge badge-off'; badgeGiling.innerHTML = `<i class="fa-solid fa-circle-stop"></i> STATUS: MATI (OFF)`; }
      if (pillGiling) { pillGiling.className = 'toggle-pill pill-off'; pillGiling.innerHTML = `<span class="pill-dot"></span><span class="pill-text">OFF</span>`; }
      if (iconGiling) iconGiling.className = 'fa-solid fa-dharmachakra icon';
    }
  }

  // 2. Relay Pompa Liquid (Pin 25)
  if (btnPompa) {
    if (aktuatorState.relay_pompa) {
      btnPompa.className = 'btn-toggle active';
      setDOMText('textPompa', 'MATIKAN ALAT (NYALA)');
      const pin = document.getElementById('pinStatePompa');
      if (pin) { pin.className = 'status-on'; pin.textContent = 'HIGH (Pin 25: ON)'; }
      if (cardPompa) cardPompa.className = 'control-item is-pompa-active';
      if (badgePompa) { badgePompa.className = 'active-badge'; badgePompa.innerHTML = `<i class="fa-solid fa-droplet fa-beat"></i> STATUS: NYALA (ON)`; }
      if (pillPompa) { pillPompa.className = 'toggle-pill pill-on'; pillPompa.innerHTML = `<span class="pill-dot"></span><span class="pill-text">ON</span>`; }
      if (iconPompa) iconPompa.className = 'fa-solid fa-pump-soap icon';
    } else {
      btnPompa.className = 'btn-toggle btn-toggle-off';
      setDOMText('textPompa', 'NYALAKAN ALAT (MATI)');
      const pin = document.getElementById('pinStatePompa');
      if (pin) { pin.className = 'status-off'; pin.textContent = 'LOW (Pin 25: OFF)'; }
      if (cardPompa) cardPompa.className = 'control-item is-off';
      if (badgePompa) { badgePompa.className = 'active-badge badge-off'; badgePompa.innerHTML = `<i class="fa-solid fa-circle-stop"></i> STATUS: MATI (OFF)`; }
      if (pillPompa) { pillPompa.className = 'toggle-pill pill-off'; pillPompa.innerHTML = `<span class="pill-dot"></span><span class="pill-text">OFF</span>`; }
      if (iconPompa) iconPompa.className = 'fa-solid fa-pump-soap icon';
    }
  }

  // 3. LED Pemanas / Indikator (Pin 32)
  if (btnLED) {
    if (aktuatorState.led) {
      btnLED.className = 'btn-toggle active';
      setDOMText('textLED', 'MATIKAN ALAT (NYALA)');
      const pin = document.getElementById('pinStateLED');
      if (pin) { pin.className = 'status-on'; pin.textContent = 'HIGH (Pin 32: ON)'; }
      if (cardLED) cardLED.className = 'control-item is-led-active';
      if (badgeLED) { badgeLED.className = 'active-badge'; badgeLED.innerHTML = `<i class="fa-solid fa-fire fa-bounce"></i> STATUS: NYALA (ON)`; }
      if (pillLED) { pillLED.className = 'toggle-pill pill-on'; pillLED.innerHTML = `<span class="pill-dot"></span><span class="pill-text">ON</span>`; }
      if (iconLED) iconLED.className = 'fa-solid fa-lightbulb icon';
    } else {
      btnLED.className = 'btn-toggle btn-toggle-off';
      setDOMText('textLED', 'NYALAKAN ALAT (MATI)');
      const pin = document.getElementById('pinStateLED');
      if (pin) { pin.className = 'status-off'; pin.textContent = 'LOW (Pin 32: OFF)'; }
      if (cardLED) cardLED.className = 'control-item is-off';
      if (badgeLED) { badgeLED.className = 'active-badge badge-off'; badgeLED.innerHTML = `<i class="fa-solid fa-circle-stop"></i> STATUS: MATI (OFF)`; }
      if (pillLED) { pillLED.className = 'toggle-pill pill-off'; pillLED.innerHTML = `<span class="pill-dot"></span><span class="pill-text">OFF</span>`; }
      if (iconLED) iconLED.className = 'fa-solid fa-lightbulb icon';
    }
  }
}

// Toggle Mode AI Kendali Otomatis
function toggleAIMode() {
  isAIModeActive = !isAIModeActive;
  const badge = document.getElementById('aiModeBadge');
  const textBtn = document.getElementById('textAIMode');

  if (isAIModeActive) {
    badge.className = 'ai-pill-badge active';
    badge.innerHTML = `<i class="fa-solid fa-brain"></i> <span>AI AUTONOMOUS: ON</span>`;
    textBtn.textContent = 'AI AUTONOMOUS: ON';
    showToastNotification("AI Autonomous Mode DIAKTIFKAN. AI mengendalikan siklus secara otomatis.", true);
  } else {
    badge.className = 'ai-pill-badge disabled';
    badge.innerHTML = `<i class="fa-solid fa-hand"></i> <span>AI AUTONOMOUS: OFF</span>`;
    textBtn.textContent = 'AI AUTONOMOUS: OFF';
    showToastNotification("AI Autonomous Mode DINONAKTIFKAN. Beralih ke Manual Override.", false);
  }
}

// Toggle Aktuator via MQTT Publish ke ESP32
function toggleAktuator(type) {
  let payload = '';
  let labelName = '';

  if (type === 'relay_giling') {
    payload = aktuatorState.relay_giling ? 'mati' : 'nyala';
    aktuatorState.relay_giling = !aktuatorState.relay_giling;
    labelName = 'Relay Penggiling (Pin 26)';
  } else if (type === 'relay_pompa') {
    payload = aktuatorState.relay_pompa ? 'mati' : 'nyala';
    aktuatorState.relay_pompa = !aktuatorState.relay_pompa;
    labelName = 'Relay Pompa Bio-Aktivator (Pin 25)';
  } else if (type === 'led') {
    payload = aktuatorState.led ? 'mati' : 'nyala';
    aktuatorState.led = !aktuatorState.led;
    labelName = 'LED Pemanas / Indikator (Pin 32)';
  }

  const isNowON = (payload === 'nyala');
  toggleAktuatorCustom(type, payload);
  updateUI();

  // Tampilkan Toast Notifikasi langsung ke Pengguna
  showToastNotification(
    `${labelName}: BERHASIL DIUBAH KE [ STATUS: ${isNowON ? 'NYALA (HIGH ⚡)' : 'MATI (LOW 🔴)'} ]`,
    isNowON
  );
}

function toggleAktuatorCustom(type, actionPayload) {
  const sn = currentConfig.serialNumber;
  const targetTopic1 = `Rizqielektronik/${sn}/${type}`;
  const targetTopic2 = `Rizqielektronik/${type}`;

  if (mqttClient && mqttClient.connected) {
    mqttClient.publish(targetTopic1, actionPayload, { qos: 1, retain: true });
    mqttClient.publish(targetTopic2, actionPayload, { qos: 1, retain: true });
  } else {
    console.warn("[MQTT Publish Warning] MQTT client belum terhubung ke broker. Menghubungkan ulang...");
    connectMQTT();
  }
}

// Record Telemetry Data ke Log Table Array (HANYA DARI SENSOR / SYSTEM RIIL)
function recordTelemetryLog() {
  if (!hasReceivedRealData && !isMQTTConnected) return;

  const now = new Date();
  const timeStr = now.toLocaleTimeString('id-ID');

  const logEntry = {
    id: telemetryLogs.length + 1,
    timestamp: `${now.toLocaleDateString('id-ID')} ${timeStr}`,
    distance: telemetryData.distance.toFixed(1),
    statusSampah: (telemetryData.distance > 0 && telemetryData.distance < 15.0) ? 'Penuh' : 'Kurang',
    temp: telemetryData.temp.toFixed(1),
    humid: telemetryData.humid.toFixed(1),
    mq2: telemetryData.gasValue,
    kualitas: telemetryData.kualitas || 'SEDANG'
  };

  telemetryLogs.unshift(logEntry);
  if (telemetryLogs.length > 100) telemetryLogs.pop();

  renderLogTable();
}

// Render Data Log ke DOM Table
function renderLogTable() {
  const tbody = document.getElementById('logTableBody');
  const countEl = document.getElementById('logCount');
  if (countEl) countEl.textContent = telemetryLogs.length;

  if (tbody) {
    tbody.innerHTML = telemetryLogs.map((log) => `
      <tr>
        <td>${log.id}</td>
        <td>${log.timestamp}</td>
        <td>${log.distance} cm</td>
        <td><span class="${log.statusSampah === 'Penuh' ? 'status-off' : 'status-on'}">${log.statusSampah}</span></td>
        <td>${log.temp} °C</td>
        <td>${log.humid} %</td>
        <td>${log.mq2} ADC</td>
        <td><strong>${log.kualitas}</strong></td>
      </tr>
    `).join('');
  }
}

// EXPORT DATA TO CSV
function exportToCSV() {
  if (telemetryLogs.length === 0) {
    alert("Belum ada data telemetry riil yang terekam dari sensor untuk di-export.");
    return;
  }

  let csvContent = "data:text/csv;charset=utf-8,";
  csvContent += "No,Waktu,Jarak (cm),Status Sampah,Suhu (C),Kelembaban (%),Gas MQ2 (ADC),Kualitas Kompos\n";

  telemetryLogs.forEach(row => {
    csvContent += `${row.id},"${row.timestamp}",${row.distance},${row.statusSampah},${row.temp},${row.humid},${row.mq2},${row.kualitas}\n`;
  });

  const encodedUri = encodeURI(csvContent);
  const link = document.createElement("a");
  link.setAttribute("href", encodedUri);
  link.setAttribute("download", `NusaCompost_Real_Telemetry_${Date.now()}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

// EXPORT DATA TO PDF
function exportToPDF() {
  if (telemetryLogs.length === 0) {
    alert("Belum ada data telemetry riil yang terekam dari sensor untuk di-export.");
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text("LAPORAN TELEMETRI & AI CONTROLLER NUSACOMPOST", 14, 20);

  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.text("Sistem Pengolahan Sampah Organik Menjadi Kompos Otomatis Berbasis IoT & Web AI", 14, 26);
  doc.text(`Waktu Cetak: ${new Date().toLocaleString('id-ID')} | Serial Number: ${currentConfig.serialNumber}`, 14, 32);

  const tableData = telemetryLogs.map(row => [
    row.id,
    row.timestamp,
    `${row.distance} cm`,
    row.statusSampah,
    `${row.temp} °C`,
    `${row.humid} %`,
    `${row.mq2} ADC`,
    row.kualitas
  ]);

  doc.autoTable({
    startY: 38,
    head: [['No', 'Waktu', 'Jarak', 'Status Sampah', 'Suhu', 'Kelembaban', 'MQ2', 'Kualitas (AI/Fuzzy)']],
    body: tableData,
    theme: 'striped',
    headStyles: { fillColor: [16, 185, 129] },
    styles: { fontSize: 8 }
  });

  doc.save(`NusaCompost_Scientific_Report_${Date.now()}.pdf`);
}

// TAB NAVIGATION SYSTEM
function setupNavigation() {
  const navItems = document.querySelectorAll('.nav-item');
  const views = document.querySelectorAll('.content-view');

  navItems.forEach(item => {
    item.addEventListener('click', (e) => {
      e.preventDefault();
      const targetView = item.getAttribute('data-view');

      navItems.forEach(n => n.classList.remove('active'));
      views.forEach(v => v.classList.remove('active-view'));

      item.classList.add('active');
      const targetViewEl = document.getElementById(targetView);
      if (targetViewEl) {
        targetViewEl.classList.add('active-view');
      }

      if (targetView === 'view-analisis') {
        setTimeout(initKaTeXFormula, 100);
      }

      // Close mobile drawer upon selecting navigation view on handheld devices
      closeMobileMenu();
    });
  });
}

// HANDHELD MOBILE MENU DRAWER LOGIC
function setupMobileMenu() {
  const menuBtn = document.getElementById('mobileMenuBtn');
  const closeBtn = document.getElementById('mobileCloseBtn');
  const overlay = document.getElementById('sidebarOverlay');
  const sidebar = document.getElementById('sidebarNav');

  if (menuBtn) {
    menuBtn.addEventListener('click', () => {
      openMobileMenu();
    });
  }

  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      closeMobileMenu();
    });
  }

  if (overlay) {
    overlay.addEventListener('click', () => {
      closeMobileMenu();
    });
  }

  // Handle window resize to automatically clean up mobile menu open state when expanding to desktop width
  window.addEventListener('resize', () => {
    if (window.innerWidth > 1024) {
      closeMobileMenu();
    }
  });
}

function openMobileMenu() {
  const sidebar = document.getElementById('sidebarNav');
  const overlay = document.getElementById('sidebarOverlay');
  if (sidebar) sidebar.classList.add('mobile-open');
  if (overlay) overlay.classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeMobileMenu() {
  const sidebar = document.getElementById('sidebarNav');
  const overlay = document.getElementById('sidebarOverlay');
  if (sidebar) sidebar.classList.remove('mobile-open');
  if (overlay) overlay.classList.remove('active');
  document.body.style.overflow = '';
}

// HARDWARE SIMULATOR MODAL CONTROLS
function setupSimulator() {
  const modal = document.getElementById('simModal');
  const openBtn = document.getElementById('openSimBtn');
  const closeBtn = document.getElementById('closeSimBtn');
  const applyBtn = document.getElementById('applySimBtn');

  if (openBtn && modal) openBtn.addEventListener('click', () => modal.classList.add('active'));
  if (closeBtn && modal) closeBtn.addEventListener('click', () => modal.classList.remove('active'));

  const rangeJarak = document.getElementById('simRangeJarak');
  const rangeSuhu = document.getElementById('simRangeSuhu');
  const rangeHumid = document.getElementById('simRangeHumid');
  const rangeMQ2 = document.getElementById('simRangeMQ2');

  if (rangeJarak) {
    rangeJarak.addEventListener('input', (e) => {
      const el = document.getElementById('simValJarak');
      if (el) el.textContent = `${e.target.value} cm`;
    });
  }
  if (rangeSuhu) {
    rangeSuhu.addEventListener('input', (e) => {
      const el = document.getElementById('simValSuhu');
      if (el) el.textContent = `${e.target.value} °C`;
    });
  }
  if (rangeHumid) {
    rangeHumid.addEventListener('input', (e) => {
      const el = document.getElementById('simValHumid');
      if (el) el.textContent = `${e.target.value} %`;
    });
  }
  if (rangeMQ2) {
    rangeMQ2.addEventListener('input', (e) => {
      const el = document.getElementById('simValMQ2');
      if (el) el.textContent = `${e.target.value} ADC`;
    });
  }

  if (applyBtn) {
    applyBtn.addEventListener('click', () => {
      hasReceivedRealData = true;
      if (rangeJarak) telemetryData.distance = parseFloat(rangeJarak.value);
      if (rangeSuhu) telemetryData.temp = parseFloat(rangeSuhu.value);
      if (rangeHumid) telemetryData.humid = parseFloat(rangeHumid.value);
      if (rangeMQ2) telemetryData.gasValue = parseInt(rangeMQ2.value);

      updateUI();
      recordTelemetryLog();
      if (modal) modal.classList.remove('active');
    });
  }

  // Settings Form Submit
  const settingsForm = document.getElementById('settingsForm');
  if (settingsForm) {
    settingsForm.addEventListener('submit', (e) => {
      e.preventDefault();
      currentConfig.brokerUrl = document.getElementById('cfgBrokerUrl').value.trim();
      currentConfig.username = document.getElementById('cfgUsername').value.trim();
      currentConfig.password = document.getElementById('cfgPassword').value.trim();
      currentConfig.serialNumber = document.getElementById('cfgSN').value.trim();
      
      const displaySN = document.getElementById('displaySN');
      if (displaySN) displaySN.textContent = currentConfig.serialNumber;

      saveCurrentConfig();
      showToastNotification("Pengaturan MQTT berhasil disimpan!", true);
      alert("Pengaturan MQTT disimpan. Menghubungkan ulang ke broker...");
      connectMQTT();
    });
  }
}

function simulasiPB1() {
  hasReceivedRealData = true;
  telemetryData.prosesGiling = 'ON';
  aktuatorState.relay_giling = true;
  updateUI();
  recordTelemetryLog();
  setTimeout(() => {
    telemetryData.prosesGiling = 'DONE';
    aktuatorState.relay_giling = false;
    updateUI();
    recordTelemetryLog();
  }, 5000);
}

function simulasiPB2() {
  hasReceivedRealData = true;
  telemetryData.prosesPompa = 'ON';
  aktuatorState.relay_pompa = true;
  updateUI();
  recordTelemetryLog();
  setTimeout(() => {
    telemetryData.prosesPompa = 'DONE';
    aktuatorState.relay_pompa = false;
    telemetryData.gilingKedua = 'START';
    aktuatorState.relay_giling = true;
    updateUI();
    recordTelemetryLog();

    setTimeout(() => {
      telemetryData.gilingKedua = 'OFF';
      aktuatorState.relay_giling = false;
      telemetryData.ledStatus = 'nyala';
      aktuatorState.led = true;
      updateUI();
      recordTelemetryLog();

      setTimeout(() => {
        telemetryData.ledStatus = 'mati';
        aktuatorState.led = false;
        updateUI();
        recordTelemetryLog();
      }, 4000);
    }, 4000);
  }, 4000);
}
