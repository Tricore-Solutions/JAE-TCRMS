'use strict';

const { getPool } = require('./pool');
const { logAudit } = require('./audit');
const { requireAuth, requireRole } = require('./auth');
const { apiError, dt } = require('./helpers');

function serialize(row) {
  return {
    id: row.id,
    employee_id: row.employee_id,
    last_name: row.last_name,
    first_name: row.first_name,
    middle_initial: row.middle_initial,
    full_name: row.full_name,
    factory: row.factory,
    line: row.line,
    team: row.team,
    employment_status: row.employment_status,
    status: row.status,
    hire_date: row.hire_date || null,
    created_at: dt(row.created_at),
    updated_at: dt(row.updated_at),
  };
}

function buildFullName(lastName, firstName, middleInitial) {
  let name = `${lastName}, ${firstName}`;
  if (middleInitial) {
    const mi = middleInitial.replace(/\.+$/, '');
    name += ` ${mi}.`;
  }
  return name;
}

async function getById(id) {
  const pool = getPool();
  const [rows] = await pool.query('SELECT * FROM employees WHERE id = ? LIMIT 1', [id]);
  return rows[0] || null;
}

async function list(params = {}) {
  requireAuth();
  const pool = getPool();
  const where = [];
  const vals = [];

  if (params.archived === true || params.archived === 'true') {
    where.push("status = 'archived'");
  } else {
    for (const field of ['status', 'factory', 'line', 'team', 'employment_status']) {
      if (params[field]) {
        where.push(`${field} = ?`);
        vals.push(params[field]);
      }
    }
    // Keep archived employees out of normal lists unless explicitly filtered
    if (!params.status) {
      where.push("status <> 'archived'");
    }
  }

  if (params.search) {
    const term = String(params.search).trim();
    if (term) {
      where.push('(full_name LIKE ? OR last_name LIKE ? OR first_name LIKE ? OR employee_id LIKE ?)');
      const like = `%${term}%`;
      vals.push(like, like, like, like);
    }
  }
  let sql = 'SELECT * FROM employees';
  if (where.length) sql += ' WHERE ' + where.join(' AND ');
  sql += ' ORDER BY full_name';
  const [rows] = await pool.query(sql, vals);
  return rows.map(serialize);
}

async function filters() {
  requireAuth();
  const pool = getPool();
  const [f] = await pool.query("SELECT DISTINCT factory FROM employees WHERE factory <> '' ORDER BY factory");
  const [l] = await pool.query("SELECT DISTINCT line FROM employees WHERE line <> '' ORDER BY line");
  const [t] = await pool.query("SELECT DISTINCT team FROM employees WHERE team <> '' ORDER BY team");
  return {
    factories: f.map((r) => r.factory),
    lines: l.map((r) => r.line),
    teams: t.map((r) => r.team),
  };
}

async function get({ id } = {}) {
  requireAuth();
  const pool = getPool();
  const row = await getById(id);
  if (!row) throw apiError('Employee not found', 404);
  const data = serialize(row);
  const trainings = require('./trainings');
  data.trainings = await trainings.listForEmployee(row.id);
  return data;
}

async function create(data = {}) {
  const user = requireRole('admin', 'encoder');
  const pool = getPool();

  const employeeId = (data.employee_id || '').trim();
  const lastName = (data.last_name || '').trim();
  const firstName = (data.first_name || '').trim();
  const middleInitial = (data.middle_initial || '').trim();

  if (!employeeId || !lastName || !firstName) {
    throw apiError('employee_id, last_name, and first_name are required', 400);
  }

  const [exists] = await pool.query('SELECT id FROM employees WHERE employee_id = ? LIMIT 1', [employeeId]);
  if (exists.length) throw apiError('Employee ID already exists', 409);

  const fullName = buildFullName(lastName, firstName, middleInitial);
  const [res] = await pool.query(
    `INSERT INTO employees
      (employee_id, last_name, first_name, middle_initial, full_name, factory, line, team,
       employment_status, status, hire_date, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(6), NOW(6))`,
    [
      employeeId, lastName, firstName, middleInitial, fullName,
      data.factory || '', data.line || '', data.team || '',
      data.employment_status || '',
      data.status || 'active', data.hire_date || null,
    ]
  );
  const id = res.insertId;
  await logAudit(user, 'CREATE', 'employees', id, `Created employee: ${fullName}`);
  const row = await getById(id);
  return serialize(row);
}

async function update({ id, data } = {}) {
  const user = requireRole('admin', 'encoder');
  const pool = getPool();
  const employee = await getById(id);
  if (!employee) throw apiError('Employee not found', 404);

  const snapshot = (e) => ({
    employee_id: e.employee_id,
    full_name: e.full_name,
    factory: e.factory,
    line: e.line,
    team: e.team,
    employment_status: e.employment_status,
    hire_date: e.hire_date || null,
    status: e.status,
  });
  const before = snapshot(employee);
  data = data || {};

  let employeeId = (data.employee_id || employee.employee_id).trim();
  if (!employeeId) throw apiError('employee_id is required', 400);
  if (employeeId !== employee.employee_id) {
    const [dup] = await pool.query('SELECT id FROM employees WHERE employee_id = ? AND id <> ? LIMIT 1', [employeeId, id]);
    if (dup.length) throw apiError('Employee ID already exists', 409);
  }

  const lastName = (data.last_name || employee.last_name || '').trim();
  const firstName = (data.first_name || employee.first_name || '').trim();
  let middleInitial = ('middle_initial' in data ? String(data.middle_initial ?? '') : (employee.middle_initial || '')).trim();
  const fullName = buildFullName(lastName, firstName, middleInitial);

  const next = {
    employee_id: employeeId,
    last_name: lastName,
    first_name: firstName,
    middle_initial: middleInitial,
    full_name: fullName,
    factory: employee.factory,
    line: employee.line,
    team: employee.team,
    employment_status: employee.employment_status,
    hire_date: employee.hire_date || null,
    status: employee.status,
  };

  for (const field of ['factory', 'line', 'team', 'employment_status', 'hire_date']) {
    if (field in data) {
      let value = data[field];
      if (field === 'hire_date' && (value === '' || value === undefined)) value = null;
      next[field] = value;
    }
  }
  if (data.status) next.status = data.status;

  await pool.query(
    `UPDATE employees SET
       employee_id = ?, last_name = ?, first_name = ?, middle_initial = ?, full_name = ?,
       factory = ?, line = ?, team = ?, employment_status = ?, status = ?,
       hire_date = ?, updated_at = NOW(6)
     WHERE id = ?`,
    [
      next.employee_id, next.last_name, next.first_name, next.middle_initial, next.full_name,
      next.factory, next.line, next.team, next.employment_status, next.status,
      next.hire_date, id,
    ]
  );

  const after = snapshot({ ...next });
  const changes = {};
  for (const key of Object.keys(before)) {
    if (before[key] !== after[key]) changes[key] = { before: before[key], after: after[key] };
  }
  await logAudit(
    user, 'UPDATE', 'employees', id,
    JSON.stringify({ summary: `Updated employee: ${fullName}`, changes })
  );

  const row = await getById(id);
  return serialize(row);
}

async function remove({ id } = {}) {
  const user = requireRole('admin', 'encoder');
  const pool = getPool();
  const employee = await getById(id);
  if (!employee) throw apiError('Employee not found', 404);

  const conn = await pool.getConnection();
  let trainingsArchived = 0;
  try {
    await conn.beginTransaction();
    await conn.query(
      "UPDATE employees SET status = 'archived', updated_at = NOW(6) WHERE id = ?",
      [id],
    );
    const [res] = await conn.query(
      `UPDATE trainings
       SET is_archived = 1, archived_at = NOW(6), updated_at = NOW(6)
       WHERE employee_id = ? AND is_archived = 0`,
      [id],
    );
    trainingsArchived = res.affectedRows || 0;
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  await logAudit(
    user,
    'DELETE',
    'employees',
    id,
    `Archived employee: ${employee.full_name} (${trainingsArchived} training record(s) archived)`,
  );
  return {
    message: 'Employee archived',
    trainings_archived: trainingsArchived,
  };
}

async function bulkArchive({ ids } = {}) {
  const user = requireRole('admin', 'encoder');
  const pool = getPool();
  const list_ = normalizeIds(ids);

  const conn = await pool.getConnection();
  let count = 0;
  let trainingsArchived = 0;
  let archivedEmployees = [];
  try {
    await conn.beginTransaction();
    const [existing] = await conn.query(
      "SELECT id, employee_id, full_name FROM employees WHERE id IN (?) AND status <> 'archived'",
      [list_],
    );
    archivedEmployees = existing;
    const archiveIds = existing.map((r) => r.id);
    if (archiveIds.length) {
      const [empRes] = await conn.query(
        "UPDATE employees SET status = 'archived', updated_at = NOW(6) WHERE id IN (?)",
        [archiveIds],
      );
      count = empRes.affectedRows || 0;
      const [trRes] = await conn.query(
        `UPDATE trainings
         SET is_archived = 1, archived_at = NOW(6), updated_at = NOW(6)
         WHERE employee_id IN (?) AND is_archived = 0`,
        [archiveIds],
      );
      trainingsArchived = trRes.affectedRows || 0;
    }
    await conn.commit();
  } catch (err) {
    try { await conn.rollback(); } catch (_) {}
    throw err;
  } finally {
    conn.release();
  }

  for (const emp of archivedEmployees) {
    await logAudit(
      user,
      'DELETE',
      'employees',
      emp.id,
      `Archived employee: ${emp.full_name} (bulk archive)`,
    );
  }
  if (count) {
    await logAudit(
      user,
      'DELETE',
      'employees',
      null,
      `Bulk archived ${count} employee(s) (${trainingsArchived} training record(s) archived)`,
    );
  }
  return {
    message: `${count} employee(s) archived`,
    count,
    trainings_archived: trainingsArchived,
  };
}

async function archived() {
  requireAuth();
  const pool = getPool();
  const [rows] = await pool.query(
    "SELECT * FROM employees WHERE status = 'archived' ORDER BY full_name",
  );
  return rows.map(serialize);
}

async function restore({ id } = {}) {
  const user = requireRole('admin', 'encoder');
  const pool = getPool();
  const employee = await getById(id);
  if (!employee) throw apiError('Employee not found', 404);
  if (employee.status !== 'archived' && employee.status !== 'inactive') {
    throw apiError('Employee is not archived', 400);
  }

  await pool.query(
    "UPDATE employees SET status = 'active', updated_at = NOW(6) WHERE id = ?",
    [id],
  );
  await logAudit(user, 'UPDATE', 'employees', id, `Restored employee: ${employee.full_name}`);
  return { message: 'Employee restored' };
}

function normalizeIds(ids) {
  const list = (Array.isArray(ids) ? ids : [])
    .map((id) => parseInt(id, 10))
    .filter((id) => Number.isFinite(id) && id > 0);
  if (!list.length) throw apiError('No IDs provided', 400);
  return [...new Set(list)];
}

async function deletePermanent({ id } = {}) {
  const user = requireRole('admin', 'encoder');
  const pool = getPool();
  const employee = await getById(id);
  if (!employee) throw apiError('Employee not found', 404);
  if (employee.status !== 'archived') {
    throw apiError('Only archived employees can be permanently deleted', 400);
  }

  const conn = await pool.getConnection();
  let trainingsDeleted = 0;
  try {
    await conn.beginTransaction();
    const [trRes] = await conn.query('DELETE FROM trainings WHERE employee_id = ?', [id]);
    trainingsDeleted = trRes.affectedRows || 0;
    const [empRes] = await conn.query(
      "DELETE FROM employees WHERE id = ? AND status = 'archived'",
      [id],
    );
    if (!(empRes.affectedRows > 0)) {
      throw apiError('Employee could not be deleted', 400);
    }
    await conn.commit();
  } catch (err) {
    try { await conn.rollback(); } catch (_) {}
    throw err;
  } finally {
    conn.release();
  }

  await logAudit(
    user,
    'DELETE',
    'employees',
    id,
    `Permanently deleted employee: ${employee.full_name} (${employee.employee_id}); ${trainingsDeleted} training record(s) removed`,
  );
  return { message: 'Employee permanently deleted', trainings_deleted: trainingsDeleted };
}

async function bulkRestore({ ids } = {}) {
  const user = requireRole('admin', 'encoder');
  const pool = getPool();
  const list_ = normalizeIds(ids);
  const [res] = await pool.query(
    "UPDATE employees SET status = 'active', updated_at = NOW(6) WHERE id IN (?) AND status IN ('archived', 'inactive')",
    [list_],
  );
  const count = res.affectedRows || 0;
  await logAudit(user, 'UPDATE', 'employees', null, `Bulk restored ${count} employee(s)`);
  return { message: `${count} employee(s) restored`, count };
}

async function bulkDelete({ ids } = {}) {
  const user = requireRole('admin', 'encoder');
  const pool = getPool();
  const list_ = normalizeIds(ids);

  const conn = await pool.getConnection();
  let count = 0;
  let trainingsDeleted = 0;
  try {
    await conn.beginTransaction();
    const [archived] = await conn.query(
      "SELECT id FROM employees WHERE id IN (?) AND status = 'archived'",
      [list_],
    );
    const archivedIds = archived.map((r) => r.id);
    if (archivedIds.length) {
      const [trRes] = await conn.query('DELETE FROM trainings WHERE employee_id IN (?)', [archivedIds]);
      trainingsDeleted = trRes.affectedRows || 0;
      const [empRes] = await conn.query(
        "DELETE FROM employees WHERE id IN (?) AND status = 'archived'",
        [archivedIds],
      );
      count = empRes.affectedRows || 0;
    }
    await conn.commit();
  } catch (err) {
    try { await conn.rollback(); } catch (_) {}
    throw err;
  } finally {
    conn.release();
  }

  await logAudit(
    user,
    'DELETE',
    'employees',
    null,
    `Bulk permanently deleted ${count} employee(s); ${trainingsDeleted} training record(s) removed`,
  );
  return { message: `${count} employee(s) permanently deleted`, count, trainings_deleted: trainingsDeleted };
}

module.exports = {
  list, filters, get, create, update, remove, archived, restore,
  deletePermanent, bulkArchive, bulkRestore, bulkDelete, serialize, getById,
};
