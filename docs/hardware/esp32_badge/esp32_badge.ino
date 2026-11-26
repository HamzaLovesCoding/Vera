/*
 * Vera badge - ESP32 reference firmware (Arduino)
 * =================================================
 *
 * UNTESTED REFERENCE. This sketch was written to match docs/BLE_SPEC.md (protocol v1), but it has
 * NOT been compiled or run on hardware by the software team. Treat it as a starting point: build
 * it, test it with nRF Connect (BLE_SPEC.md section 9), and fix what the real board needs.
 *
 * Board:     any ESP32 with Bluetooth LE (ESP32, ESP32-S3, ESP32-C3), Arduino core "esp32" by
 *            Espressif (Boards Manager). Uses the BLE library bundled with that core (Bluedroid
 *            API: BLEDevice / BLEServer / BLESecurity), as in core versions 2.0.x and early 3.x.
 *            Newer cores changed parts of the BLESecurity API; adjust if it does not compile.
 *            No extra libraries.
 *
 * Wiring (change the pins below to match your board):
 *   BUTTON_PIN  -> push button -> GND        (internal pull-up, pressed = LOW)
 *   MOTOR_PIN   -> 1 kOhm -> NPN transistor base (e.g. 2N2222); motor between 3V3 and collector,
 *                  emitter to GND, flyback diode (1N4148) across the motor.
 *   BATTERY_PIN -> middle of a 100k/100k voltage divider from the LiPo + terminal (ADC pin).
 *
 * What it does:
 *   - Advertises the Vera service UUID, name "Vera Badge XXXX".
 *   - Detects single / long (2 s) / double / triple presses ON THE BADGE (BLE_SPEC.md section 4).
 *   - Sends one Button Event notification per gesture: [0x01, code, seq LE16, uptime LE32].
 *   - Never queues events while disconnected: it vibrates "attention" and drops them.
 *   - Plays haptic patterns written to the Haptic Command characteristic.
 *   - Serves Badge Info and the standard Battery Service.
 *   - Just Works bonding; new bonds only in pairing mode (power on while holding the button 5 s,
 *     or first boot with no bond).
 */

#include <Arduino.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <BLESecurity.h>
#include <esp_gap_ble_api.h>
#include <esp_mac.h>

// ---- Pins (change for your board) ------------------------------------------------------------
static const int BUTTON_PIN = 9;
static const int MOTOR_PIN = 5;
static const int BATTERY_PIN = 2;

// ---- Protocol constants (must match docs/BLE_SPEC.md and mobile/src/badge/protocol.ts) --------
#define VERA_SERVICE_UUID      "5935a001-cfd2-4822-b181-dfb6cf111b00"
#define BUTTON_EVENT_UUID      "5935a002-cfd2-4822-b181-dfb6cf111b00"
#define HAPTIC_COMMAND_UUID    "5935a003-cfd2-4822-b181-dfb6cf111b00"
#define BADGE_INFO_UUID        "5935a004-cfd2-4822-b181-dfb6cf111b00"

static const uint8_t PROTOCOL_VERSION = 0x01;
static const uint8_t FW_MAJOR = 0;
static const uint8_t FW_MINOR = 1;

enum EventCode : uint8_t { EV_SINGLE = 0x01, EV_LONG = 0x02, EV_DOUBLE = 0x03, EV_TRIPLE = 0x04 };

// ---- Gesture timings (BLE_SPEC.md section 4) ---------------------------------------------------
static const uint32_t DEBOUNCE_MS = 25;
static const uint32_t LONG_PRESS_MS = 2000;
static const uint32_t MULTI_TAP_GAP_MS = 400;
static const uint32_t PAIRING_HOLD_MS = 5000;     // hold at power-on to enter pairing mode
static const uint32_t PAIRING_WINDOW_MS = 60000;  // accept a new bond for this long

// ---- Advertising intervals (units of 0.625 ms) -------------------------------------------------
static const uint16_t ADV_FAST = 160;   // 100 ms
static const uint16_t ADV_SLOW = 1600;  // 1000 ms
static const uint32_t FAST_ADV_MS = 30000;

// ---- Haptic patterns: pairs of (on ms, off ms), 0/0 terminates ---------------------------------
struct Step { uint16_t onMs; uint16_t offMs; };
static const Step PATTERN_CONFIRM[]     = {{120, 120}, {120, 0}, {0, 0}};
static const Step PATTERN_CANCEL[]      = {{500, 0}, {0, 0}};
static const Step PATTERN_CHECKIN[]     = {{60, 180}, {60, 180}, {60, 0}, {0, 0}};
static const Step PATTERN_ATTENTION[]   = {{250, 250}, {250, 0}, {0, 0}};
static const Step PATTERN_SENT[]        = {{80, 120}, {80, 120}, {300, 0}, {0, 0}};
static const Step PATTERN_TICK[]        = {{30, 0}, {0, 0}};
static const Step PATTERN_LONG_ACK[]    = {{150, 0}, {0, 0}};
static const Step PATTERN_PAIRING[]     = {{400, 200}, {400, 200}, {400, 0}, {0, 0}};

// ---- State -------------------------------------------------------------------------------------
static BLEServer *server = nullptr;
static BLECharacteristic *buttonChar = nullptr;
static BLECharacteristic *hapticChar = nullptr;
static BLECharacteristic *infoChar = nullptr;
static BLECharacteristic *batteryChar = nullptr;
static BLE2902 *buttonCccd = nullptr;

static volatile bool connected = false;
static bool pairingMode = false;
static uint32_t pairingUntil = 0;
static uint32_t advertisingSince = 0;
static bool slowAdvertising = false;
static uint16_t sequence = 0;
static uint8_t lastBatteryPercent = 255;

// ---- Haptic player (non-blocking) --------------------------------------------------------------
static const Step *hapticPattern = nullptr;
static uint8_t hapticIndex = 0;
static bool hapticOn = false;
static uint32_t hapticPhaseEnd = 0;
static uint8_t hapticDuty = 204;  // 80 % of 255

static void motor(bool on) { analogWrite(MOTOR_PIN, on ? hapticDuty : 0); }

static void playPattern(const Step *pattern, uint8_t intensityPercent = 80) {
  uint16_t pct = intensityPercent > 100 ? 100 : intensityPercent;
  hapticDuty = (uint8_t)((pct * 255) / 100);
  hapticPattern = pattern;
  hapticIndex = 0;
  hapticOn = true;
  hapticPhaseEnd = millis() + pattern[0].onMs;
  motor(true);
}

static void stopPattern() {
  hapticPattern = nullptr;
  motor(false);
}

static void updateHaptics() {
  if (!hapticPattern) return;
  uint32_t now = millis();
  if ((int32_t)(now - hapticPhaseEnd) < 0) return;
  const Step &step = hapticPattern[hapticIndex];
  if (hapticOn) {
    motor(false);
    hapticOn = false;
    hapticPhaseEnd = now + step.offMs;
    return;
  }
  hapticIndex++;
  const Step &next = hapticPattern[hapticIndex];
  if (next.onMs == 0 && next.offMs == 0) {
    stopPattern();
    return;
  }
  hapticOn = true;
  hapticPhaseEnd = now + next.onMs;
  motor(true);
}

// ---- Bonds -------------------------------------------------------------------------------------
static int bondCount() { return esp_ble_get_bond_device_num(); }

static void removeAllBonds() {
  int n = esp_ble_get_bond_device_num();
  if (n <= 0) return;
  esp_ble_bond_dev_t *list = (esp_ble_bond_dev_t *)malloc(sizeof(esp_ble_bond_dev_t) * n);
  if (!list) return;
  esp_ble_get_bond_device_list(&n, list);
  for (int i = 0; i < n; i++) esp_ble_remove_bond_device(list[i].bd_addr);
  free(list);
}

/** Keep only `keep` (the phone that just bonded): one bonded phone at a time. */
static void removeOtherBonds(const esp_bd_addr_t keep) {
  int n = esp_ble_get_bond_device_num();
  if (n <= 1) return;
  esp_ble_bond_dev_t *list = (esp_ble_bond_dev_t *)malloc(sizeof(esp_ble_bond_dev_t) * n);
  if (!list) return;
  esp_ble_get_bond_device_list(&n, list);
  for (int i = 0; i < n; i++) {
    if (memcmp(list[i].bd_addr, keep, sizeof(esp_bd_addr_t)) != 0) esp_ble_remove_bond_device(list[i].bd_addr);
  }
  free(list);
}

// ---- Payloads (BLE_SPEC.md section 3) ----------------------------------------------------------
static void putU32(uint8_t *out, uint32_t v) {
  out[0] = v & 0xff;
  out[1] = (v >> 8) & 0xff;
  out[2] = (v >> 16) & 0xff;
  out[3] = (v >> 24) & 0xff;
}

static void updateBadgeInfo() {
  uint8_t info[8];
  info[0] = PROTOCOL_VERSION;
  info[1] = (bondCount() > 0 ? 0x01 : 0x00) | (pairingMode ? 0x02 : 0x00);
  putU32(&info[2], millis());
  info[6] = FW_MAJOR;
  info[7] = FW_MINOR;
  infoChar->setValue(info, sizeof(info));
}

static void sendGesture(EventCode code) {
  bool subscribed = connected && buttonCccd && buttonCccd->getNotifications();
  if (!subscribed) {
    // Never queue: a late safety tap must not act. Tell the wearer to look at the phone.
    playPattern(PATTERN_ATTENTION);
    return;
  }
  sequence++;
  uint8_t payload[8];
  payload[0] = PROTOCOL_VERSION;
  payload[1] = code;
  payload[2] = sequence & 0xff;
  payload[3] = (sequence >> 8) & 0xff;
  putU32(&payload[4], millis());
  buttonChar->setValue(payload, sizeof(payload));
  buttonChar->notify();
}

// ---- Battery -----------------------------------------------------------------------------------
static uint8_t readBatteryPercent() {
  // Divider halves the voltage: 4.2 V full -> 2.1 V at the pin, 3.3 V empty -> 1.65 V.
  uint32_t mv = analogReadMilliVolts(BATTERY_PIN) * 2;
  if (mv <= 3300) return 0;
  if (mv >= 4200) return 100;
  return (uint8_t)((mv - 3300) * 100 / 900);
}

static void updateBattery(bool notifyIfChanged) {
  uint8_t pct = readBatteryPercent();
  bool changed = lastBatteryPercent == 255 || abs((int)pct - (int)lastBatteryPercent) >= 5;
  if (!changed) return;
  lastBatteryPercent = pct;
  batteryChar->setValue(&pct, 1);
  if (notifyIfChanged && connected) batteryChar->notify();
}

// ---- Advertising -------------------------------------------------------------------------------
static void startAdvertising(bool fast) {
  BLEAdvertising *adv = BLEDevice::getAdvertising();
  adv->stop();
  adv->setMinInterval(fast ? ADV_FAST : ADV_SLOW);
  adv->setMaxInterval(fast ? ADV_FAST + 16 : ADV_SLOW + 160);
  BLEDevice::startAdvertising();
  slowAdvertising = !fast;
  advertisingSince = millis();
}

// ---- BLE callbacks -----------------------------------------------------------------------------
static int bondsAtConnect = 0;

class ServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer *) override {
    connected = true;
    bondsAtConnect = bondCount();
    updateBadgeInfo();
  }
  void onDisconnect(BLEServer *) override {
    connected = false;
    startAdvertising(true);  // straight back to fast advertising (BLE_SPEC.md section 7)
  }
};

class HapticCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) override {
    // getData()/getLength() avoid String conversions; works on core 2.x and 3.x.
    size_t len = c->getLength();
    const uint8_t *data = c->getData();
    if (len < 1) return;
    uint8_t intensity = len >= 2 ? data[1] : 80;
    switch (data[0]) {
      case 0x00: stopPattern(); break;
      case 0x01: playPattern(PATTERN_CONFIRM, intensity); break;
      case 0x02: playPattern(PATTERN_CANCEL, intensity); break;
      case 0x03: playPattern(PATTERN_CHECKIN, intensity > 60 ? 60 : intensity); break;
      case 0x04: playPattern(PATTERN_ATTENTION, intensity); break;
      case 0x05: playPattern(PATTERN_SENT, intensity); break;
      default: break;  // unknown ids are ignored
    }
  }
};

class InfoCallbacks : public BLECharacteristicCallbacks {
  void onRead(BLECharacteristic *) override { updateBadgeInfo(); }  // fresh uptime on every read
};

class SecurityCallbacks : public BLESecurityCallbacks {
  uint32_t onPassKeyRequest() override { return 0; }
  void onPassKeyNotify(uint32_t) override {}
  bool onConfirmPIN(uint32_t) override { return pairingMode; }
  bool onSecurityRequest() override { return true; }
  void onAuthenticationComplete(esp_ble_auth_cmpl_t cmpl) override {
    if (!cmpl.success) return;
    bool isNewBond = bondCount() > bondsAtConnect;
    if (isNewBond && !pairingMode) {
      // A phone we don't know bonded outside pairing mode: refuse it.
      esp_ble_remove_bond_device(cmpl.bd_addr);
      server->disconnect(server->getConnId());
      return;
    }
    if (pairingMode) {
      removeOtherBonds(cmpl.bd_addr);
      pairingMode = false;
      playPattern(PATTERN_SENT);
    }
  }
};

// ---- Gesture detector (BLE_SPEC.md section 4) --------------------------------------------------
static bool rawLast = false;          // last raw reading (true = pressed)
static uint32_t rawChangedAt = 0;
static bool pressed = false;          // debounced state
static uint32_t pressedAt = 0;
static bool longFired = false;
static uint8_t tapCount = 0;
static uint32_t lastReleaseAt = 0;

static void onPressDown(uint32_t now) {
  pressed = true;
  pressedAt = now;
  longFired = false;
  playPattern(PATTERN_TICK);
}

static void onRelease(uint32_t now) {
  pressed = false;
  if (longFired) {
    longFired = false;  // the long press was already reported while held
    return;
  }
  tapCount++;
  lastReleaseAt = now;
}

static void updateGestures() {
  uint32_t now = millis();
  bool raw = digitalRead(BUTTON_PIN) == LOW;
  if (raw != rawLast) {
    rawLast = raw;
    rawChangedAt = now;
  }
  if (raw != pressed && now - rawChangedAt >= DEBOUNCE_MS) {
    if (raw) onPressDown(now);
    else onRelease(now);
  }
  if (pressed && !longFired && now - pressedAt >= LONG_PRESS_MS) {
    longFired = true;
    tapCount = 0;  // a tap followed by a hold is only a long press
    playPattern(PATTERN_LONG_ACK);
    sendGesture(EV_LONG);
  }
  if (!pressed && tapCount > 0 && now - lastReleaseAt >= MULTI_TAP_GAP_MS) {
    EventCode code = tapCount == 1 ? EV_SINGLE : tapCount == 2 ? EV_DOUBLE : EV_TRIPLE;
    tapCount = 0;
    sendGesture(code);
  }
}

// ---- Setup / loop ------------------------------------------------------------------------------
static bool heldAtPowerOn() {
  uint32_t start = millis();
  while (digitalRead(BUTTON_PIN) == LOW) {
    if (millis() - start >= PAIRING_HOLD_MS) return true;
    delay(10);
  }
  return false;
}

void setup() {
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  pinMode(MOTOR_PIN, OUTPUT);
  motor(false);
  delay(50);

  bool enterPairing = heldAtPowerOn();
  sequence = (uint16_t)random(65536);  // any start value works: the phone resets de-dup per connection

  uint8_t mac[6];
  esp_read_mac(mac, ESP_MAC_BT);
  char name[24];
  snprintf(name, sizeof(name), "Vera Badge %02X%02X", mac[4], mac[5]);
  BLEDevice::init(name);

  // Security: LE Secure Connections, bonding, no input/output ("Just Works").
  BLEDevice::setEncryptionLevel(ESP_BLE_SEC_ENCRYPT);
  BLEDevice::setSecurityCallbacks(new SecurityCallbacks());
  BLESecurity *security = new BLESecurity();
  security->setAuthenticationMode(ESP_LE_AUTH_REQ_SC_BOND);
  security->setCapability(ESP_IO_CAP_NONE);
  security->setInitEncryptionKey(ESP_BLE_ENC_KEY_MASK | ESP_BLE_ID_KEY_MASK);
  security->setRespEncryptionKey(ESP_BLE_ENC_KEY_MASK | ESP_BLE_ID_KEY_MASK);

  if (enterPairing) removeAllBonds();
  pairingMode = enterPairing || bondCount() == 0;
  pairingUntil = millis() + PAIRING_WINDOW_MS;
  if (enterPairing) playPattern(PATTERN_PAIRING);

  server = BLEDevice::createServer();
  server->setCallbacks(new ServerCallbacks());

  // Vera service
  BLEService *vera = server->createService(VERA_SERVICE_UUID);
  buttonChar = vera->createCharacteristic(BUTTON_EVENT_UUID, BLECharacteristic::PROPERTY_NOTIFY);
  buttonChar->setAccessPermissions(ESP_GATT_PERM_READ_ENCRYPTED);
  buttonCccd = new BLE2902();
  buttonCccd->setAccessPermissions(ESP_GATT_PERM_READ_ENCRYPTED | ESP_GATT_PERM_WRITE_ENCRYPTED);
  buttonChar->addDescriptor(buttonCccd);

  hapticChar = vera->createCharacteristic(
      HAPTIC_COMMAND_UUID, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  hapticChar->setAccessPermissions(ESP_GATT_PERM_WRITE_ENCRYPTED);
  hapticChar->setCallbacks(new HapticCallbacks());

  infoChar = vera->createCharacteristic(BADGE_INFO_UUID, BLECharacteristic::PROPERTY_READ);
  infoChar->setAccessPermissions(ESP_GATT_PERM_READ_ENCRYPTED);
  infoChar->setCallbacks(new InfoCallbacks());
  updateBadgeInfo();
  vera->start();

  // Standard Battery Service
  BLEService *battery = server->createService(BLEUUID((uint16_t)0x180F));
  batteryChar = battery->createCharacteristic(
      BLEUUID((uint16_t)0x2A19), BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY);
  batteryChar->addDescriptor(new BLE2902());
  updateBattery(false);
  battery->start();

  // Advertising: service UUID in the advertising packet, name in the scan response.
  BLEAdvertising *adv = BLEDevice::getAdvertising();
  adv->addServiceUUID(VERA_SERVICE_UUID);
  adv->setScanResponse(true);
  BLEAdvertisementData scanResponse;
  scanResponse.setName(name);
  adv->setScanResponseData(scanResponse);
  startAdvertising(true);
}

void loop() {
  updateGestures();
  updateHaptics();

  uint32_t now = millis();
  if (pairingMode && bondCount() > 0 && (int32_t)(now - pairingUntil) >= 0) pairingMode = false;
  if (!connected && !slowAdvertising && now - advertisingSince >= FAST_ADV_MS) startAdvertising(false);

  static uint32_t lastBatteryCheck = 0;
  if (now - lastBatteryCheck >= 60000) {
    lastBatteryCheck = now;
    updateBattery(true);
  }
  delay(5);
}
