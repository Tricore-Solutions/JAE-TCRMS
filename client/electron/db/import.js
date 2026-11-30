'use strict';

const XLSX = require('xlsx');
const { getPool } = require('./pool');
const { logAudit } = require('./audit');
const { requireRole } = require('./auth');
const {
  apiError, calcExpiration, compactKey, canonicalizeTeam,
  normalizeCertRecert, normalizePassFail, normalizeRemarks,
} = require('./helpers');

const HEADER_ALIASES = {
  'id no.': 'employee_id',
  'id no': 'employee_id',
  'employee id': 'employee_id',
  'full name': 'full_name',
  'employment': 'employment_status',
  'employment status': 'employment_status',
  'date hired': 'hire_date',
  'date hired (yyyy-mm-dd)': 'hire_date',
  'date hired (mm/dd/yyyy)': 'hire_date',
  'team': 'team',
  'line': 'line',
  'classification': 'process_classification',
  'training title': 'title',
  'category': 'category',
  'number of takes': 'take',
  'take': 'take',
  'validity (year / months)': 'validity',
  'validity': 'validity',
  'training date': 'training_date',
  'training date (yyyy-mm-dd)': 'training_date',
  'training date (mm/dd/yyyy)': 'training_date',
  'trainer': 'trainer',
  'expiration': 'expiration_date',
  'expiration (yyyy-mm-dd)': 'expiration_date',
  'expiration (mm/dd/yyyy)': 'expiration_date',
  'remarks': 'remarks',
  'factory (1st / 2nd)': 'factory',
  'factory': 'factory',
  'cert/recert': 'cert_recert',
  'cert/re-cert': 'cert_recert',
  'cert/un cert': 'cert_recert',
  'cert/uncert': 'cert_recert',
  'passed/failed': 'pass_fail',
  'pass/fail': 'pass_fail',
};

const OFFICIAL_CATEGORIES = [
  'Orientation',
  'Process Certification',
  'Inspection Certification',
  'New Employees Training',
  'Taping Certification',
  'Technician Basic Training',
  'Measuring Certification',
  "Leader's Training",
  'Technician Specialized Training',
];

const PROCESS_CLASSIFICATIONS = [
  'Beginner', 'Basic', 'Expert', 'Advanced', 'Non-sensing', 'Sensing',
  'Critical', 'Difficult', 'Easy', 'Special',
];

const FACTORIES = ['1ST', '2ND'];

const EMPLOYMENT_STATUSES = [
  'FAMSI - Proby',
  'FAMSI - Reg',
  'MDHII - Proby',
  'MDHII - Reg',
  'Regular - JAE',
];

const CLASSIFICATION_ALIASES = {
  sensing: 'Sensing',
  nonsensing: 'Non-sensing',
};

const FACTORY_ALIASES = {
  '1': '1ST',
  first: '1ST',
  '1stfactory': '1ST',
  factory1: '1ST',
  '2': '2ND',
  second: '2ND',
  '2ndfactory': '2ND',
  factory2: '2ND',
};

const TAKE_RE = /(\d+)/;
const VALIDITY_DAYS_RE = /^\s*([\d.]+)\s*(day|days|d|week|weeks|wk|wks)\s*$/i;
const VALIDITY_MONTHS_RE = /^\s*([\d.]+)\s*(year|years|yr|yrs|month|months|mo|mos)?\s*$/i;

function normHeader(value) {
  return String(value == null ? '' : value).trim().toLowerCase().replace(/\s+/g, ' ');
}

function cellStr(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' && Number.isInteger(value)) return String(value);
  return String(value).trim();
}

function pad(n) { return String(n).padStart(2, '0'); }

function serialToISO(serial) {
  const millis = Date.UTC(1899, 11, 30) + serial * 86400000;
  const d = new Date(millis);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

function parseExcelDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  if (typeof value === 'number') {
    return serialToISO(value);
  }
  const text = cellStr(value);
  if (!text) return null;
  const iso = text.slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const d = new Date(`${iso}T00:00:00Z`);
    if (!Number.isNaN(d.getTime())) return iso;
  }
  // Display/export format: MM/DD/YYYY
  const mdy = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (mdy) {
    const month = Number(mdy[1]);
    const day = Number(mdy[2]);
    const year = Number(mdy[3]);
    const d = new Date(Date.UTC(year, month - 1, day));
    if (
      !Number.isNaN(d.getTime())
      && d.getUTCFullYear() === year
      && d.getUTCMonth() === month - 1
      && d.getUTCDate() === day
    ) {
      return `${year}-${pad(month)}-${pad(day)}`;
    }
    return null;
  }
  const num = Number(text);
  if (!Number.isNaN(num)) return serialToISO(num);
  return null;
}

function parseFullName(fullName) {
  fullName = (fullName || '').trim();
  if (!fullName) return ['', '', '', ''];

  if (fullName.includes(',')) {
    const idx = fullName.indexOf(',');
    const last = fullName.slice(0, idx);
    const rest = fullName.slice(idx + 1);
    const parts = rest.trim().split(/\s+/).filter(Boolean);
    const first = parts[0] || '';
    let mi = '';
    if (parts.length > 1) mi = parts[1][0].toUpperCase();
    return [last.trim(), first, mi, fullName];
  }

  const parts = fullName.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return [parts[0], parts[0], '', fullName];
  const first = parts[0];
  const last = parts[parts.length - 1];
  const mi = parts.length > 2 ? parts[1][0].toUpperCase() : '';
  return [last, first, mi, fullName];
}

/** Match a cell to a known option (case/punctuation-insensitive). Unknown spelling -> null. */
function matchOption(value, options, aliases = {}) {
  const raw = cellStr(value);
  if (!raw) return null;
  const key = compactKey(raw);
  if (Object.prototype.hasOwnProperty.call(aliases, key)) return aliases[key];
  const hit = options.find((opt) => compactKey(opt) === key);
  return hit || null;
}

const TAKE_WORD_ALIASES = {
  first: 1,
  '1st': 1,
  second: 2,
  '2nd': 2,
  third: 3,
  '3rd': 3,
  fourth: 4,
  '4th': 4,
  fifth: 5,
  '5th': 5,
};

function parseTake(value) {
  const text = cellStr(value);
  if (!text) return 1;
  const match = TAKE_RE.exec(text);
  if (match) {
    const take = parseInt(match[1], 10);
    return take > 0 ? take : null;
  }
  const key = compactKey(text.replace(/take/gi, ''));
  if (Object.prototype.hasOwnProperty.call(TAKE_WORD_ALIASES, key)) {
    return TAKE_WORD_ALIASES[key];
  }
  return null;
}

/** Values that mean "no expiry" in Excel validity/expiration cells. */
const NO_EXPIRY_VALIDITY_KEYS = new Set([
  '0', '00', '000', '0.0', '0.00',
  'na', 'none', 'null', 'nil', 'empty',
  'noexpiry', 'noexpiration', 'noexp', 'noexpire', 'noexpirationdate', 'noexpirydate',
  'forever', 'indefinite', 'unlimited', 'lifetime',
  'withoutvalidity', 'novalidity', 'notapplicable',
]);

function isNoExpiryValidity(value) {
  if (value === null || value === undefined) return true;
  if (typeof value === 'number') return value === 0;
  const text = cellStr(value);
  if (!text) return true;
  const key = compactKey(text);
  if (!key) return true; // "-", "--", "..."
  return NO_EXPIRY_VALIDITY_KEYS.has(key);
}

function parseValidity(value) {
  if (isNoExpiryValidity(value)) {
    return { months: 0, days: null, noExpiry: true };
  }

  const text = cellStr(value);

  const daysMatch = VALIDITY_DAYS_RE.exec(text);
  if (daysMatch) {
    let amount = parseFloat(daysMatch[1]);
    const unit = daysMatch[2].toLowerCase();
    if (unit.startsWith('w')) amount *= 7;
    if (!Number.isFinite(amount) || amount <= 0) {
      return { months: 0, days: null, noExpiry: true };
    }
    return { months: null, days: Math.round(amount), noExpiry: false };
  }

  const monthsMatch = VALIDITY_MONTHS_RE.exec(text);
  if (!monthsMatch) return { months: null, days: null, noExpiry: false };
  let amount = parseFloat(monthsMatch[1]);
  const unit = (monthsMatch[2] || 'months').toLowerCase();
  if (unit.startsWith('y')) amount *= 12;
  if (!Number.isFinite(amount) || amount <= 0) {
    return { months: 0, days: null, noExpiry: true };
  }
  return { months: amount, days: null, noExpiry: false };
}

function parseValidityMonths(value) {
  return parseValidity(value).months;
}

function preferTeamSpellings(teams) {
  return [...teams].sort((a, b) => {
    const aScore = /^TEAM\s/.test(a) ? 0 : /^team\b/i.test(a) ? 1 : 2;
    const bScore = /^TEAM\s/.test(b) ? 0 : /^team\b/i.test(b) ? 1 : 2;
    if (aScore !== bScore) return aScore - bScore;
    return String(a).localeCompare(String(b));
  });
}

function buildTeamAliases(knownTeams) {
  const aliases = {};
  for (const team of preferTeamSpellings(knownTeams)) {
    const key = compactKey(team);
    if (key && !Object.prototype.hasOwnProperty.call(aliases, key)) aliases[key] = team;
    const m = String(team).match(/^team\s*[-_:.]?\s*(.+)$/i);
    if (m) {
      const suffixKey = compactKey(m[1]);
      if (suffixKey && !Object.prototype.hasOwnProperty.call(aliases, suffixKey)) {
        aliases[suffixKey] = team;
      }
    }
  }
  return aliases;
}

function mapTeam(value, knownTeams = []) {
  const raw = cellStr(value);
  if (!raw) return '';
  const aliases = buildTeamAliases(knownTeams);
  const matched = matchOption(value, knownTeams, aliases);
  if (matched) return canonicalizeTeam(matched);
  const canonical = canonicalizeTeam(raw);
  if (canonical && canonical !== raw) {
    const matchedCanonical = matchOption(canonical, knownTeams, aliases);
    if (matchedCanonical) return canonicalizeTeam(matchedCanonical);
  }
  return canonical;
}

function mapClassification(value) {
  return matchOption(value, PROCESS_CLASSIFICATIONS, CLASSIFICATION_ALIASES) || '';
}

function mapCategory(value) {
  return matchOption(value, OFFICIAL_CATEGORIES) || '';
}

function mapFactory(value) {
  return matchOption(value, FACTORIES, FACTORY_ALIASES) || '';
}

function mapEmploymentStatus(value) {
  return matchOption(value, EMPLOYMENT_STATUSES) || '';
}

function parseCertRecert(value) {
  const raw = cellStr(value);
  if (!raw) return 'CERT'; // blank -> system default
  return normalizeCertRecert(raw); // unrecognized spelling -> null
}

function parsePassFail(value) {
  const raw = cellStr(value);
  if (!raw) return 'Passed';
  return normalizePassFail(raw);
}

function parseRemarks(value) {
  const raw = cellStr(value);
  if (!raw) return 'ACTIVE';
  return normalizeRemarks(raw);
}

function buildTrainingPayload(item, employeeDbId, user) {
  const title = item.title;
  const trainingDate = parseExcelDate(item.training_date);
  const take = parseTake(item.take);

  const validity = parseValidity(item.validity);
  let validityMonths = validity.months;
  let validityDays = validity.days;
  let expirationDate = isNoExpiryValidity(item.expiration_date)
    ? null
    : parseExcelDate(item.expiration_date);

  if (validity.noExpiry) {
    // Blank validity + an explicit expiration date → keep the date, don't invent months.
    // Explicit no-expiry markers (0, -, none, etc.) always clear expiration.
    const validityBlank = !cellStr(item.validity);
    if (validityBlank && expirationDate) {
      validityMonths = null;
      validityDays = null;
    } else {
      validityMonths = 0;
      validityDays = null;
      expirationDate = null;
    }
  } else if (expirationDate === null && (validityMonths !== null || validityDays !== null)) {
    expirationDate = calcExpiration(trainingDate, validityMonths, validityDays);
  }

  return {
    employee_id: employeeDbId,
    title,
    category: mapCategory(item.category),
    training_date: trainingDate,
    trainer: cellStr(item.trainer),
    validity_months: validityMonths,
    validity_days: validityDays,
    expiration_date: expirationDate,
    process_classification: mapClassification(item.process_classification),
    remarks: parseRemarks(item.remarks) || '',
    worker_line_status: 'Floating',
    cert_recert: parseCertRecert(item.cert_recert) || '',
    pass_fail: parsePassFail(item.pass_fail) || '',
    take: take == null ? 1 : take,
    created_by: user && user.id != null ? user.id : null,
  };
}

function mapHeaders(headerRow) {
  const mapping = {};
  headerRow.forEach((cell, idx) => {
    const key = HEADER_ALIASES[normHeader(cell)];
    if (key && !(key in mapping)) mapping[key] = idx;
  });
  return mapping;
}

/** Non-blank header labels that are not in HEADER_ALIASES (preserve order). */
function unrecognizedHeaders(headerRow) {
  const seen = new Set();
  const out = [];
  for (const cell of headerRow || []) {
    const label = cellStr(cell);
    if (!label) continue;
    if (HEADER_ALIASES[normHeader(cell)]) continue;
    if (seen.has(label)) continue;
    seen.add(label);
    out.push(label);
  }
  return out;
}

function rowDict(values, headerMap) {
  const data = {};
  for (const [key, idx] of Object.entries(headerMap)) {
    data[key] = idx < values.length ? values[idx] : null;
  }
  return data;
}

function readImportRows(bytes) {
  const wb = XLSX.read(bytes, { type: 'array', cellDates: false });
  const sheetName = wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];
  if (!ws) throw apiError('The Excel file is empty.', 400);

  const matrix = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, blankrows: false, defval: null });
  if (!matrix.length) throw apiError('The Excel file is empty.', 400);

  const headerRow = matrix[0];
  const headerMap = mapHeaders(headerRow);
  const unrecognizedColumns = unrecognizedHeaders(headerRow);
  const required = ['employee_id', 'title', 'training_date'];
  const missing = required.filter((k) => !(k in headerMap));
  if (missing.length) {
    const labels = { employee_id: 'ID NO.', title: 'TRAINING TITLE', training_date: 'TRAINING DATE' };
    throw apiError('Missing required column(s): ' + missing.sort().map((m) => labels[m]).join(', '), 400);
  }

  const parsed = [];
  for (let i = 1; i < matrix.length; i++) {
    const values = matrix[i] || [];
    if (values.every((v) => v === null || v === undefined || String(v).trim() === '')) continue;
    const raw = rowDict(values, headerMap);
    const employeeId = cellStr(raw.employee_id);
    const title = cellStr(raw.title);
    if (!employeeId && !title) continue;
    parsed.push({ row: i + 1, ...raw, employee_id: employeeId, title });
  }
  return { rows: parsed, unrecognizedColumns };
}

async function importTrainingRecords(bytes, user) {
  const pool = getPool();
  const { rows, unrecognizedColumns } = readImportRows(bytes);
  if (!rows.length) throw apiError('No data rows found in the Excel file.', 400);

  const [existingTeamRows] = await pool.query(
    "SELECT DISTINCT team FROM employees WHERE team IS NOT NULL AND team <> ''",
  );
  const knownTeams = [
    ...new Set([
      ...existingTeamRows.map((r) => r.team),
      ...rows.map((item) => canonicalizeTeam(item.team)).filter(Boolean),
    ]),
  ];

  const errors = [];
  const employeePayloads = new Map(); // employee_id -> attrs (last wins)

  for (const item of rows) {
    const empCode = item.employee_id;
    if (!empCode) {
      errors.push({ row: item.row, error: 'Missing ID NO.' });
      continue;
    }
    const fullName = cellStr(item.full_name);
    let [lastName, firstName, middleInitial, normalizedName] = parseFullName(fullName);
    if (!normalizedName) {
      normalizedName = empCode;
      lastName = empCode;
      firstName = empCode;
    }
    employeePayloads.set(empCode, {
      employee_id: empCode,
      last_name: lastName || empCode,
      first_name: firstName || empCode,
      middle_initial: middleInitial,
      full_name: normalizedName,
      factory: mapFactory(item.factory),
      line: cellStr(item.line),
      team: mapTeam(item.team, knownTeams),
      employment_status: mapEmploymentStatus(item.employment_status),
      hire_date: parseExcelDate(item.hire_date),
      status: 'active',
    });
  }

  const codes = [...employeePayloads.keys()];
  const UPDATE_FIELDS = ['last_name', 'first_name', 'middle_initial', 'full_name',
    'factory', 'line', 'team', 'employment_status', 'hire_date', 'status'];

  const conn = await pool.getConnection();
  let createdCount = 0;
  let toCreateCount = 0;
  let toUpdateCount = 0;

  try {
    await conn.beginTransaction();

    // Load existing employees
    const existing = new Map();
    if (codes.length) {
      const [existingRows] = await conn.query('SELECT * FROM employees WHERE employee_id IN (?)', [codes]);
      for (const e of existingRows) existing.set(e.employee_id, e);
    }

    const toCreate = [];
    const toUpdate = []; // { id, values: {...} }

    for (const [code, attrs] of employeePayloads) {
      const emp = existing.get(code);
      if (!emp) {
        toCreate.push(attrs);
        continue;
      }
      let changed = false;
      const merged = {};
      for (const field of UPDATE_FIELDS) {
        const value = attrs[field];
        const isBlank = (value === null || value === undefined || value === '');
        if (isBlank && field !== 'hire_date') {
          merged[field] = emp[field];
          continue;
        }
        const existingVal = field === 'hire_date' ? (emp[field] || null) : emp[field];
        if (existingVal !== value) changed = true;
        merged[field] = value;
      }
      if (changed) toUpdate.push({ id: emp.id, values: merged });
    }

    toCreateCount = toCreate.length;
    toUpdateCount = toUpdate.length;

    if (toCreate.length) {
      const cols = ['employee_id', ...UPDATE_FIELDS];
      const placeholders = toCreate.map(() => `(${cols.map(() => '?').join(', ')}, NOW(6), NOW(6))`).join(', ');
      const values = [];
      for (const attrs of toCreate) {
        values.push(attrs.employee_id);
        for (const f of UPDATE_FIELDS) values.push(attrs[f] === undefined ? null : attrs[f]);
      }
      await conn.query(
        `INSERT INTO employees (${cols.join(', ')}, created_at, updated_at) VALUES ${placeholders}`,
        values
      );
    }

    for (const upd of toUpdate) {
      const setSql = UPDATE_FIELDS.map((f) => `${f} = ?`).join(', ');
      const vals = UPDATE_FIELDS.map((f) => upd.values[f]);
      await conn.query(`UPDATE employees SET ${setSql}, updated_at = NOW(6) WHERE id = ?`, [...vals, upd.id]);
    }

    // Re-fetch employees to resolve ids
    const employees = new Map();
    if (codes.length) {
      const [empRows] = await conn.query('SELECT id, employee_id FROM employees WHERE employee_id IN (?)', [codes]);
      for (const e of empRows) employees.set(e.employee_id, e);
    }

    // Insert every valid Excel row as a new training record (no dedupe / update).
    const trainingsToCreate = [];

    for (const item of rows) {
      const empCode = item.employee_id;
      const title = cellStr(item.title);
      if (!empCode || !title) {
        if (empCode || title) errors.push({ row: item.row, error: 'Missing ID NO. or TRAINING TITLE' });
        continue;
      }
      const employee = employees.get(empCode);
      if (!employee) {
        errors.push({ row: item.row, error: `Employee ${empCode} could not be created` });
        continue;
      }
      const trainingDate = parseExcelDate(item.training_date);
      if (!trainingDate) {
        errors.push({ row: item.row, error: 'Invalid or missing TRAINING DATE' });
        continue;
      }

      trainingsToCreate.push(buildTrainingPayload({ ...item, title }, employee.id, user));
    }

    if (trainingsToCreate.length) {
      const cols = ['employee_id', 'title', 'category', 'training_date', 'trainer', 'validity_months',
        'validity_days', 'expiration_date', 'process_classification', 'remarks',
        'worker_line_status', 'cert_recert', 'pass_fail', 'take', 'is_archived', 'created_by'];
      const batchSize = 500;
      for (let i = 0; i < trainingsToCreate.length; i += batchSize) {
        const batch = trainingsToCreate.slice(i, i + batchSize);
        const placeholders = batch.map(() => `(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NOW(6), NOW(6))`).join(', ');
        const values = [];
        for (const t of batch) {
          values.push(
            t.employee_id, t.title, t.category, t.training_date, t.trainer, t.validity_months,
            t.validity_days, t.expiration_date, t.process_classification, t.remarks,
            t.worker_line_status, t.cert_recert, t.pass_fail, t.take, t.created_by
          );
        }
        await conn.query(
          `INSERT INTO trainings (${cols.join(', ')}, created_at, updated_at) VALUES ${placeholders}`,
          values
        );
        createdCount += batch.length;
      }
    }

    await conn.commit();
  } catch (e) {
    try { await conn.rollback(); } catch (_) {}
    throw e;
  } finally {
    conn.release();
  }

  await logAudit(
    user, 'IMPORT', 'trainings', null,
    `Imported trainings: ${createdCount} created, ` +
    `${toCreateCount} employees added, ${toUpdateCount} employees updated, ` +
    `${errors.length} row errors`,
  );

  return {
    rows_read: rows.length,
    employees_created: toCreateCount,
    employees_updated: toUpdateCount,
    trainings_created: createdCount,
    trainings_updated: 0,
    trainings_unchanged: 0,
    duplicates_skipped: 0,
    errors: errors.slice(0, 50),
    error_count: errors.length,
    unrecognized_columns: unrecognizedColumns,
  };
}

async function importExcel({ filename, bytes } = {}) {
  requireRole('admin', 'encoder');
  const name = (filename || '').toLowerCase();
  if (!bytes) throw apiError('Excel file is required', 400);
  if (!(name.endsWith('.xlsx') || name.endsWith('.xlsm'))) {
    throw apiError('Please upload an .xlsx Excel file', 400);
  }
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return importTrainingRecords(data, require('./auth').getCurrentUser());
}

module.exports = {
  importExcel,
  importTrainingRecords,
  readImportRows,
  parseExcelDate,
  parseValidityMonths,
  parseCertRecert,
  parsePassFail,
  buildTrainingPayload,
};
