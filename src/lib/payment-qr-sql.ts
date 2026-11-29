export const PAYMENT_QR_SQL = `
-- ===== Company payment QR code (safe to run again) =====
alter table companies add column if not exists qr_code text default '';
`;
