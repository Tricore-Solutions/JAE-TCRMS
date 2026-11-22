export const VALIDITY_UNITS = [
  { id: 'months', label: 'months' },
  { id: 'weeks', label: 'weeks' },
  { id: 'days', label: 'days' },
];

export const DEFAULT_VALIDITY_AMOUNT = '12';
export const DEFAULT_VALIDITY_UNIT = 'months';

export function recordToValidityForm(record) {
  if (!record) {
    return {
      noExpiry: false,
      amount: DEFAULT_VALIDITY_AMOUNT,
      unit: DEFAULT_VALIDITY_UNIT,
    };
  }

  // Use != null checks — Number(null) === 0 and would falsely look like no-expiry.
  const hasDays = record.validity_days != null && Number(record.validity_days) > 0;
  const hasMonths = record.validity_months != null && Number(record.validity_months) > 0;
  const monthsIsExplicitZero = record.validity_months != null && Number(record.validity_months) === 0;

  if (monthsIsExplicitZero && !hasDays) {
    return {
      noExpiry: true,
      amount: DEFAULT_VALIDITY_AMOUNT,
      unit: DEFAULT_VALIDITY_UNIT,
    };
  }

  if (!hasMonths && !hasDays && !record.expiration_date) {
    return {
      noExpiry: true,
      amount: DEFAULT_VALIDITY_AMOUNT,
      unit: DEFAULT_VALIDITY_UNIT,
    };
  }

  if (hasDays) {
    const days = Number(record.validity_days);
    if (days % 7 === 0) {
      return { noExpiry: false, amount: String(days / 7), unit: 'weeks' };
    }
    return { noExpiry: false, amount: String(days), unit: 'days' };
  }

  if (hasMonths) {
    return {
      noExpiry: false,
      amount: String(Number(record.validity_months)),
      unit: 'months',
    };
  }

  return {
    noExpiry: false,
    amount: DEFAULT_VALIDITY_AMOUNT,
    unit: DEFAULT_VALIDITY_UNIT,
  };
}

export function validityFormToPayload({ noExpiry, amount, unit }) {
  if (noExpiry) {
    return { validity_months: 0, validity_days: null };
  }

  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) {
    return { validity_months: 12, validity_days: null };
  }

  if (unit === 'days') {
    return { validity_months: null, validity_days: Math.round(n) };
  }
  if (unit === 'weeks') {
    return { validity_months: null, validity_days: Math.round(n * 7) };
  }
  return { validity_months: n, validity_days: null };
}

export function formatValidityLabel(record) {
  if (!record) return '—';

  const hasDays = record.validity_days != null && Number(record.validity_days) > 0;
  const hasMonths = record.validity_months != null && Number(record.validity_months) > 0;
  const monthsIsExplicitZero = record.validity_months != null && Number(record.validity_months) === 0;

  if ((monthsIsExplicitZero && !hasDays) || (!hasMonths && !hasDays && !record.expiration_date)) {
    return 'No expiry';
  }

  if (hasDays) {
    const days = Number(record.validity_days);
    if (days % 7 === 0) {
      const weeks = days / 7;
      return `${weeks} ${weeks === 1 ? 'week' : 'weeks'}`;
    }
    return `${days} ${days === 1 ? 'day' : 'days'}`;
  }

  if (hasMonths) {
    const months = Number(record.validity_months);
    return `${months} ${months === 1 ? 'month' : 'months'}`;
  }

  return '—';
}

export function calcExpirationPreview(trainingDate, { noExpiry, amount, unit } = {}) {
  if (!trainingDate || noExpiry) return null;

  const { validity_months, validity_days } = validityFormToPayload({ noExpiry, amount, unit });
  const d = new Date(`${trainingDate}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;

  if (validity_days) {
    d.setDate(d.getDate() + validity_days);
    return d.toISOString().split('T')[0];
  }

  if (validity_months) {
    const months = Number(validity_months);
    const whole = Math.floor(months);
    const frac = months - whole;
    d.setMonth(d.getMonth() + whole);
    if (frac) {
      const daysInMonth = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(d.getDate() + Math.round(daysInMonth * frac));
    }
    return d.toISOString().split('T')[0];
  }

  return null;
}

export function getValidityPreviewLabel({ noExpiry, amount, unit } = {}) {
  if (noExpiry) return 'No expiry';
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return '';
  const unitLabel = unit === 'months'
    ? (n === 1 ? 'month' : 'months')
    : unit === 'weeks'
      ? (n === 1 ? 'week' : 'weeks')
      : (n === 1 ? 'day' : 'days');
  return `${n} ${unitLabel}`;
}
