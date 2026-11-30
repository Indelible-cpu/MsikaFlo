# Retail Hardware & Peripherals Setup Guide
## MsikaFlo — Thermal Printers, Barcode Scanners, Cash Drawers & Biometrics

**Document Reference:** HW-MSIKAFLO-2026-V2.5  
**Version:** 2.5.1  
**Target Hardware:** POS Terminals, Desktop Workstations, Tablets & Handhelds  
**Jurisdiction:** Republic of Malawi  
**Date:** November 2026  

---

## 1. Supported Peripherals Architecture

MsikaFlo interfaces with standard commercial retail POS hardware through Web APIs (WebUSB, Web Bluetooth, and standard OS printer drivers):

```mermaid
graph LR
    Terminal[POS Terminal / Tablet] -->|USB / WebUSB| Printer[ESC/POS Thermal Printer]
    Printer -->|RJ11 / RJ12 24V Kickout| Drawer[Metal Cash Drawer]
    Terminal -->|HID Keyboard Wedge / Bluetooth| Scanner[Barcode / QR Scanner]
    Terminal -->|WebAuthn / FIDO2| Biometrics[Fingerprint / Windows Hello Sensor]
```

---

## 2. Thermal Receipt Printer Setup (ESC/POS)

### 2.1 Supported Printer Types
- **Standard Desktop USB:** 80mm ESC/POS thermal printers (Epson TM-T20, Xprinter XP-N160II, POS-80).
- **Mobile Portable Bluetooth:** 58mm portable battery-powered thermal printers (GOOJPRT, MPT-II, POS-58).

### 2.2 Driver & Browser Setup (Windows / Android)
1. **Windows POS Terminals:**
   - Install the manufacturer's POS printer driver.
   - In Windows **Printers & Scanners**, rename the printer to `MsikaFlo-Receipt-Printer`.
   - Set paper format:
     - 80mm roll: `72mm x Receipt` (font scaling auto-fit).
     - 58mm roll: `48mm x Receipt`.
   - In Chrome / Edge settings under **Print Settings**, set **Margins: None** and uncheck **Headers and footers**.
2. **Silent Background Printing (Kiosk Mode):**
   - To print receipts instantly on "Complete Sale" without showing the Windows print preview dialog:
     ```cmd
     chrome.exe --kiosk --kiosk-printing "https://msikaflo.web.app/pos"
     ```

---

## 3. Metal Cash Drawer Wiring & Automatic Kick-Out

### 3.1 RJ11 / RJ12 Interface
Cash drawers do not connect directly to the computer; they connect to the back of the thermal receipt printer using an **RJ11 / RJ12 6-pin modular cable**.

### 3.2 Automated Kick-out Configuration
1. Open Windows **Printer Properties → Device Settings**.
2. Locate **Cash Drawer Configuration** or **Peripheral Unit Type**.
3. Select **Open Before Printing** or **Open After Printing** (Pulse duration: `50ms` / Pin 2).
4. When a Cash sale completes in MsikaFlo, the printer sends the ESC/POS kick-out pulse (`ESC p 0 25 250`), automatically triggering the drawer solenoid to pop open.

---

## 4. Barcode Scanner Setup (HID & Camera)

### 4.1 USB Handheld Scanners (Keyboard Wedge Mode)
MsikaFlo supports any standard 1D/2D USB barcode scanner (Honeywell, Zebra, Netum, Datalogic) out of the box:
- Ensure the scanner is set to **USB HID Mode** (default factory setting).
- Ensure the scanner transmits a carriage return / newline (`Enter` suffix) after reading a barcode. (Scan the "Add Enter Suffix" barcode from the scanner manual).
- In the MsikaFlo POS screen, scanned barcodes automatically populate the search field and add the item directly into the cart without requiring manual clicks.

### 4.2 Camera Barcode & AI Visual Recognition
- For tablet/mobile installations, tap the **Camera Scan** button inside the POS terminal.
- Grant browser camera permissions (`navigator.mediaDevices.getUserMedia`).
- The camera engine reads standard Code 128, EAN-13, and QR codes via `html5-qrcode` and MobileNet visual recognition.

---

## 5. Biometric Passkey & Hardware Authenticator Setup

MsikaFlo utilizes hardware-grade FIDO2 / WebAuthn biometrics:

### 5.1 Windows Terminals (Windows Hello)
- Supported hardware: USB Fingerprint Readers (Synaptics, Kensington VeriMark) or built-in IR webcams.
- Setup:
  1. Open Windows **Settings → Accounts → Sign-in options → Windows Hello Fingerprint**.
  2. Enroll staff fingerprints.
  3. In MsikaFlo, navigate to **Settings → Biometrics & Passkeys** and click **Register This Device**.

### 5.2 Android Tablets & Phones
- Supported hardware: Any Android 10+ device equipped with a capacitive or in-display optical/ultrasonic fingerprint scanner.
- Setup:
  1. Register staff fingerprints in Android OS Security settings.
  2. In MsikaFlo Chrome/PWA, click **Register This Device**; confirm the native biometric prompt.
