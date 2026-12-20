import QRCode from 'qrcode';
import type { RideRequest } from '../types/ride';
import { getVehicleConfig } from './rideLogic';
import { buildUpiPaymentUri, resolveDriverUpiId } from './tripSafety';

function renderUpiQrSvg(uri: string): string {
  try {
    const qr = QRCode.create(uri, { errorCorrectionLevel: 'M' });
    const size = qr.modules.size;
    let rects = '';
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        if (qr.modules.get(x, y)) {
          rects += `<rect x="${x + 2}" y="${y + 2}" width="1" height="1" fill="#0f172a"/>`;
        }
      }
    }
    const vb = size + 4;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vb} ${vb}" width="128" height="128" shape-rendering="crispEdges" role="img" aria-label="UPI Payment QR"><rect width="${vb}" height="${vb}" fill="#ffffff"/>${rects}</svg>`;
  } catch {
    return '';
  }
}

export function formatRideDateTime(timestamp: number): string {
  try {
    const d = new Date(timestamp);
    return d.toLocaleString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return new Date().toLocaleDateString('en-IN');
  }
}

export function generateReceiptHtml(ride: RideRequest): string {
  const vehicle = getVehicleConfig(ride.vehicleType);
  const formattedDate = formatRideDateTime(ride.createdAt);
  const distanceCharge = Math.max(0, ride.fareInr - vehicle.baseFare);
  const upiId = resolveDriverUpiId(ride);
  const upiUri = buildUpiPaymentUri({
    upiId,
    payeeName: ride.driverName || 'DesiRide Driver',
    amountInr: ride.fareInr,
    rideId: ride.id,
  });
  const qrSvg = renderUpiQrSvg(upiUri);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>DesiRide Receipt - ${ride.id}</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      background: #f8fafc;
      color: #0f172a;
      margin: 0;
      padding: 24px;
      display: flex;
      justify-content: center;
    }
    .receipt-card {
      background: #ffffff;
      width: 100%;
      max-width: 480px;
      border: 1px solid #e2e8f0;
      border-radius: 16px;
      padding: 28px;
      box-shadow: 0 4px 16px rgba(0,0,0,0.06);
    }
    .header {
      text-align: center;
      border-bottom: 2px dashed #e2e8f0;
      padding-bottom: 20px;
      margin-bottom: 20px;
    }
    .brand-title {
      font-size: 22px;
      font-weight: 800;
      color: #047857;
      margin: 0;
      letter-spacing: -0.5px;
    }
    .brand-sub {
      font-size: 12px;
      color: #64748b;
      margin-top: 4px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    .receipt-badge {
      display: inline-block;
      margin-top: 10px;
      background: #ecfdf5;
      color: #047857;
      font-size: 11px;
      font-weight: 700;
      padding: 4px 10px;
      border-radius: 9999px;
      border: 1px solid #a7f3d0;
    }
    .meta-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
      margin-bottom: 20px;
      font-size: 13px;
    }
    .meta-item span {
      display: block;
      color: #64748b;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
    }
    .meta-item strong {
      color: #0f172a;
      font-size: 13px;
    }
    .route-box {
      background: #f8fafc;
      border: 1px solid #f1f5f9;
      border-radius: 12px;
      padding: 14px;
      margin-bottom: 20px;
    }
    .route-stop {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      font-size: 13px;
    }
    .route-stop:first-child {
      margin-bottom: 12px;
    }
    .dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
      margin-top: 4px;
      flex-shrink: 0;
    }
    .dot-pickup { background: #047857; }
    .dot-drop { background: #d97706; }
    .route-label {
      font-size: 11px;
      color: #64748b;
      text-transform: uppercase;
      font-weight: 700;
    }
    .route-name {
      font-weight: 700;
      color: #0f172a;
    }
    .table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 20px;
      font-size: 13px;
    }
    .table th {
      text-align: left;
      padding: 8px 0;
      color: #64748b;
      font-size: 11px;
      text-transform: uppercase;
      border-bottom: 1px solid #e2e8f0;
    }
    .table td {
      padding: 8px 0;
      border-bottom: 1px solid #f1f5f9;
    }
    .table .amount {
      text-align: right;
      font-weight: 600;
    }
    .total-row td {
      font-size: 16px;
      font-weight: 800;
      color: #0f172a;
      border-top: 2px solid #0f172a;
      border-bottom: none;
      padding-top: 12px;
    }
    .footer {
      text-align: center;
      margin-top: 24px;
      padding-top: 16px;
      border-top: 1px solid #e2e8f0;
      font-size: 12px;
      color: #64748b;
    }
    .print-btn {
      display: block;
      width: 100%;
      margin-top: 18px;
      background: #0f172a;
      color: #ffffff;
      border: none;
      padding: 12px;
      border-radius: 10px;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
    }
    .print-btn:hover {
      background: #1e293b;
    }
    @media print {
      body {
        background: #ffffff;
        padding: 0;
      }
      .receipt-card {
        border: none;
        box-shadow: none;
        padding: 0;
      }
      .print-btn {
        display: none !important;
      }
    }
  </style>
</head>
<body>
  <div class="receipt-card">
    <div class="header">
      <h1 class="brand-title">DesiRide देशीराइड</h1>
      <div class="brand-sub">Local Town Ride Receipt / यात्रा रसीद</div>
      <div class="receipt-badge">PAID IN CASH · नकद भुगतान</div>
    </div>

    <div class="meta-grid">
      <div class="meta-item">
        <span>Booking ID</span>
        <strong>#${ride.id}</strong>
      </div>
      <div class="meta-item">
        <span>Date & Time</span>
        <strong>${formattedDate}</strong>
      </div>
      <div class="meta-item">
        <span>Vehicle</span>
        <strong>${vehicle.name} (${vehicle.hinglishLabel})</strong>
      </div>
      <div class="meta-item">
        <span>Driver</span>
        <strong>${ride.driverName || 'Partner Driver'}</strong>
      </div>
    </div>

    <div class="route-box">
      <div class="route-stop">
        <div class="dot dot-pickup"></div>
        <div>
          <div class="route-label">Pickup Point</div>
          <div class="route-name">${ride.pickupLandmark}</div>
        </div>
      </div>
      <div class="route-stop">
        <div class="dot dot-drop"></div>
        <div>
          <div class="route-label">Drop Destination</div>
          <div class="route-name">${ride.dropLandmark}</div>
        </div>
      </div>
    </div>

    <table class="table">
      <thead>
        <tr>
          <th>Fare Item</th>
          <th style="text-align: right;">Amount (₹)</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>Base Fare</td>
          <td class="amount">₹${vehicle.baseFare}</td>
        </tr>
        <tr>
          <td>Distance Charge (${ride.distanceKm.toFixed(1)} km)</td>
          <td class="amount">₹${distanceCharge}</td>
        </tr>
        <tr class="total-row">
          <td>Total Cash Fare Paid</td>
          <td class="amount">₹${ride.fareInr}</td>
        </tr>
      </tbody>
    </table>

    ${
      qrSvg
        ? `<div style="display:flex;align-items:center;gap:14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px;margin-bottom:16px;">
      <div style="background:#ffffff;border:1px solid #cbd5e1;border-radius:8px;padding:6px;line-height:0;">${qrSvg}</div>
      <div style="font-size:12px;color:#334155;">
        <div style="font-weight:800;color:#0f172a;margin-bottom:4px;">Scan to Pay via UPI QR</div>
        <div>UPI ID: <strong>${upiId}</strong></div>
        <div style="margin-top:4px;color:#64748b;">GPay · PhonePe · Paytm · BHIM</div>
      </div>
    </div>`
        : ''
    }

    <div class="footer">
      <p style="margin: 0 0 4px 0;"><strong>Thank you for choosing DesiRide!</strong></p>
      <p style="margin: 0;">Direct Cash or UPI paid to driver. Transparent local rates with no hidden fees.</p>
      <button class="print-btn" onclick="window.print()">Print or Save as PDF</button>
    </div>
  </div>
</body>
</html>`;
}

export function downloadReceipt(ride: RideRequest) {
  const htmlContent = generateReceiptHtml(ride);
  const blob = new Blob([htmlContent], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `DesiRide_Receipt_${ride.id}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function openPrintableReceipt(ride: RideRequest) {
  const htmlContent = generateReceiptHtml(ride);
  const printWindow = window.open('', '_blank');
  if (printWindow) {
    printWindow.document.open();
    printWindow.document.write(htmlContent);
    printWindow.document.close();
  } else {
    // If popups are blocked, download the file
    downloadReceipt(ride);
  }
}
