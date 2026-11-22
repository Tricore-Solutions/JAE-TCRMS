'use strict';

const { getPool } = require('./pool');
const {
  apiError, today, daysFromToday, normalizeCertRecert, normalizePassFail, calcCertStatus,
} = require('./helpers');

const LIST_SELECT = `SELECT t.*, e.full_name AS employee_name, e.employee_id AS emp_code,
  e.factory AS factory, e.line AS line, e.team AS team
  FROM trainings t JOIN employees e ON e.id = t.employee_id`;

function serializeTraining(row) {
  const exp = row.expiration_date ? String(row.expiration_date).slice(0, 10) : null;
  return {
    id: row.id,
    employee_id: row.employee_id,
    title: row.title,
    category: row.category,
    training_date: row.training_date ? String(row.training_date).slice(0, 10) : null,
    trainer: row.trainer,
    validity_months: row.validity_months,
    validity_days: row.validity_days,
    expiration_date: exp,
    process_classification: row.process_classification,
    remarks: row.remarks,
    worker_line_status: row.worker_line_status,
    cert_recert: normalizeCertRecert(row.cert_recert) || row.cert_recert || '',
    pass_fail: normalizePassFail(row.pass_fail) || row.pass_fail || '',
    take: row.take,
    employee_name: row.employee_name,
    emp_code: row.emp_code,
    factory: row.factory,
    line: row.line,
    team: row.team,
  };
}

async function trainings(params = {}) {
  const pool = getPool();
  const where = ['t.is_archived = 0', "e.status = 'active'"];
  const vals = [];

  if (params.factory) { where.push('e.factory = ?'); vals.push(params.factory); }
  if (params.line) { where.push('e.line LIKE ?'); vals.push(`%${params.line}%`); }
  if (params.team) { where.push('e.team = ?'); vals.push(params.team); }
  if (params.category) { where.push('t.category = ?'); vals.push(params.category); }
  if (params.title) { where.push('t.title LIKE ?'); vals.push(`%${params.title}%`); }
  if (params.cert_recert) {
    const cert = normalizeCertRecert(params.cert_recert);
    if (cert) { where.push('t.cert_recert = ?'); vals.push(cert); }
  }
  if (params.pass_fail) {
    const passFail = normalizePassFail(params.pass_fail);
    if (passFail) { where.push('t.pass_fail = ?'); vals.push(passFail); }
  }
  if (params.take) { where.push('t.take = ?'); vals.push(parseInt(params.take, 10)); }
  if (params.date_from) { where.push('t.training_date >= ?'); vals.push(params.date_from); }
  if (params.date_to) { where.push('t.training_date <= ?'); vals.push(params.date_to); }
  if (params.expiry_from) { where.push('t.expiration_date IS NOT NULL AND t.expiration_date >= ?'); vals.push(params.expiry_from); }
  if (params.expiry_to) { where.push('t.expiration_date IS NOT NULL AND t.expiration_date <= ?'); vals.push(params.expiry_to); }
  if (params.search) {
    const term = String(params.search).trim();
    if (term) {
      where.push(`(
        e.full_name LIKE ? OR e.last_name LIKE ? OR e.first_name LIKE ?
        OR e.employee_id LIKE ? OR t.title LIKE ? OR e.line LIKE ?
      )`);
      const like = `%${term}%`;
      vals.push(like, like, like, like, like, like);
    }
  }

  const current = today();
  const in10 = daysFromToday(10);
  if (params.expired === 'true') {
    where.push('t.expiration_date IS NOT NULL AND t.expiration_date < ?');
    vals.push(current);
  } else if (params.expiring_soon === 'true') {
    where.push('t.expiration_date IS NOT NULL AND t.expiration_date >= ? AND t.expiration_date <= ?');
    vals.push(current, in10);
  } else if (params.no_expiry === 'true') {
    where.push('t.expiration_date IS NULL');
  }

  const [rows] = await pool.query(
    `${LIST_SELECT} WHERE ${where.join(' AND ')} ORDER BY t.training_date DESC, t.id DESC`,
    vals,
  );
  return rows.map(serializeTraining);
}

async function filters() {
  const pool = getPool();
  const [l] = await pool.query(
    "SELECT DISTINCT line FROM employees WHERE status = 'active' AND line <> '' ORDER BY line",
  );
  const [t] = await pool.query(
    "SELECT DISTINCT team FROM employees WHERE status = 'active' AND team <> '' ORDER BY team",
  );
  return {
    lines: l.map((r) => r.line),
    teams: t.map((r) => r.team),
  };
}

async function employees(params = {}) {
  const pool = getPool();
  const current = today();

  const where = [];
  const whereVals = [];

  if (params.status) { where.push('e.status = ?'); whereVals.push(params.status); }
  else { where.push("e.status = 'active'"); }

  if (params.team) { where.push('e.team = ?'); whereVals.push(params.team); }
  if (params.employment_status) { where.push('e.employment_status = ?'); whereVals.push(params.employment_status); }
  if (params.search) {
    const term = String(params.search).trim();
    if (term) {
      where.push('(e.full_name LIKE ? OR e.last_name LIKE ? OR e.first_name LIKE ? OR e.employee_id LIKE ?)');
      const like = `%${term}%`;
      whereVals.push(like, like, like, like);
    }
  }

  if (params.training_title) {
    where.push('EXISTS (SELECT 1 FROM trainings t WHERE t.employee_id = e.id AND t.is_archived = 0 AND t.title LIKE ?)');
    whereVals.push(`%${params.training_title}%`);
  }

  if (params.expiry_from || params.expiry_to) {
    let sub = 'SELECT 1 FROM trainings t WHERE t.employee_id = e.id AND t.is_archived = 0 AND t.expiration_date IS NOT NULL';
    if (params.expiry_from) { sub += ' AND t.expiration_date >= ?'; whereVals.push(params.expiry_from); }
    if (params.expiry_to) { sub += ' AND t.expiration_date <= ?'; whereVals.push(params.expiry_to); }
    where.push(`EXISTS (${sub})`);
  }

  if (params.training_from || params.training_to) {
    let sub = 'SELECT 1 FROM trainings t WHERE t.employee_id = e.id AND t.is_archived = 0 AND t.training_date IS NOT NULL';
    if (params.training_from) { sub += ' AND t.training_date >= ?'; whereVals.push(params.training_from); }
    if (params.training_to) { sub += ' AND t.training_date <= ?'; whereVals.push(params.training_to); }
    where.push(`EXISTS (${sub})`);
  }

  if (params.cert_status === 'expired') {
    where.push('EXISTS (SELECT 1 FROM trainings t WHERE t.employee_id = e.id AND t.is_archived = 0 AND t.expiration_date IS NOT NULL AND t.expiration_date < ?)');
    whereVals.push(current);
  } else if (params.cert_status === 'expiring30') {
    where.push('EXISTS (SELECT 1 FROM trainings t WHERE t.employee_id = e.id AND t.is_archived = 0 AND t.expiration_date IS NOT NULL AND t.expiration_date >= ? AND t.expiration_date <= ?)');
    whereVals.push(current, daysFromToday(30));
  } else if (params.cert_status === 'expiring60') {
    where.push('EXISTS (SELECT 1 FROM trainings t WHERE t.employee_id = e.id AND t.is_archived = 0 AND t.expiration_date IS NOT NULL AND t.expiration_date >= ? AND t.expiration_date <= ?)');
    whereVals.push(current, daysFromToday(60));
  }

  const sql = `SELECT e.id, e.employee_id, e.full_name, e.factory, e.line, e.team,
      e.employment_status, e.hire_date, e.status,
      (SELECT COUNT(*) FROM trainings t WHERE t.employee_id = e.id AND t.is_archived = 0) AS total_trainings,
      (SELECT COUNT(*) FROM trainings t WHERE t.employee_id = e.id AND t.is_archived = 0
         AND (t.remarks IS NULL OR t.remarks <> 'INACTIVE')
         AND t.expiration_date IS NOT NULL AND t.expiration_date < ?) AS expired_count,
      (SELECT GROUP_CONCAT(DISTINCT t.title ORDER BY t.title SEPARATOR ', ')
         FROM trainings t WHERE t.employee_id = e.id AND t.is_archived = 0
           AND (t.remarks IS NULL OR t.remarks <> 'INACTIVE') AND t.title <> '') AS training_titles
    FROM employees e
    WHERE ${where.join(' AND ')}
    ORDER BY e.full_name`;

  const [rows] = await pool.query(sql, [current, ...whereVals]);
  return rows.map((r) => ({
    id: r.id,
    employee_id: r.employee_id,
    full_name: r.full_name,
    factory: r.factory,
    line: r.line,
    team: r.team,
    employment_status: r.employment_status,
    hire_date: r.hire_date || null,
    status: r.status,
    total_trainings: Number(r.total_trainings),
    expired_count: Number(r.expired_count),
    training_titles: r.training_titles || '',
  }));
}

async function trainingTitles() {
  const pool = getPool();
  const [rows] = await pool.query("SELECT DISTINCT title FROM trainings WHERE is_archived = 0 AND title <> '' ORDER BY title");
  return rows.map((r) => r.title);
}

async function employeeTrainings({ id, training_title, expiry_from, expiry_to, training_from, training_to, cert_status } = {}) {
  const pool = getPool();
  const current = today();

  const [empRows] = await pool.query('SELECT * FROM employees WHERE id = ? LIMIT 1', [id]);
  const employee = empRows[0];
  if (!employee) throw apiError('Employee not found', 404);

  const where = ['employee_id = ?', 'is_archived = 0'];
  const vals = [id];
  if (training_title) { where.push('title LIKE ?'); vals.push(`%${training_title}%`); }
  if (expiry_from) { where.push('expiration_date IS NOT NULL AND expiration_date >= ?'); vals.push(expiry_from); }
  if (expiry_to) { where.push('expiration_date IS NOT NULL AND expiration_date <= ?'); vals.push(expiry_to); }
  if (training_from) { where.push('training_date IS NOT NULL AND training_date >= ?'); vals.push(training_from); }
  if (training_to) { where.push('training_date IS NOT NULL AND training_date <= ?'); vals.push(training_to); }
  if (cert_status === 'expired') {
    where.push('expiration_date IS NOT NULL AND expiration_date < ?');
    vals.push(current);
  } else if (cert_status === 'expiring30') {
    where.push('expiration_date IS NOT NULL AND expiration_date >= ? AND expiration_date <= ?');
    vals.push(current, daysFromToday(30));
  } else if (cert_status === 'expiring60') {
    where.push('expiration_date IS NOT NULL AND expiration_date >= ? AND expiration_date <= ?');
    vals.push(current, daysFromToday(60));
  }

  const [rows] = await pool.query(
    `SELECT * FROM trainings WHERE ${where.join(' AND ')} ORDER BY training_date DESC, id DESC`,
    vals
  );

  const trainings = rows.map((t) => {
    const exp = t.expiration_date ? String(t.expiration_date).slice(0, 10) : null;
    return {
      id: t.id,
      title: t.title,
      category: t.category,
      training_date: t.training_date ? String(t.training_date).slice(0, 10) : null,
      trainer: t.trainer,
      validity_months: t.validity_months,
      expiration_date: exp,
      worker_line_status: t.worker_line_status,
      cert_recert: normalizeCertRecert(t.cert_recert),
      take: t.take,
      process_classification: t.process_classification,
      remarks: t.remarks,
      cert_status: calcCertStatus({ remarks: t.remarks, expiration_date: exp }),
    };
  });

  return {
    employee: {
      id: employee.id,
      employee_id: employee.employee_id,
      full_name: employee.full_name,
      factory: employee.factory,
      line: employee.line,
      team: employee.team,
      employment_status: employee.employment_status,
      hire_date: employee.hire_date || null,
    },
    trainings,
  };
}

async function exportDirectory() {
  const pool = getPool();
  const current = today();

  const [employeeRows] = await pool.query(
    `SELECT e.id, e.employee_id, e.full_name, e.factory, e.line, e.team,
      e.employment_status, e.hire_date, e.status,
      (SELECT COUNT(*) FROM trainings t WHERE t.employee_id = e.id AND t.is_archived = 0) AS total_trainings,
      (SELECT COUNT(*) FROM trainings t WHERE t.employee_id = e.id AND t.is_archived = 0
         AND (t.remarks IS NULL OR t.remarks <> 'INACTIVE')
         AND t.expiration_date IS NOT NULL AND t.expiration_date < ?) AS expired_count
    FROM employees e
    WHERE e.status = 'active'
    ORDER BY e.full_name`,
    [current],
  );

  const [trainingRows] = await pool.query(
    `SELECT e.employee_id, e.full_name, e.factory, e.line, e.team,
      t.title, t.category, t.process_classification, t.training_date, t.expiration_date,
      t.cert_recert, t.take, t.trainer, t.remarks
    FROM trainings t
    JOIN employees e ON e.id = t.employee_id
    WHERE t.is_archived = 0 AND e.status = 'active'
    ORDER BY e.full_name ASC, t.training_date DESC, t.id DESC`,
  );

  const employees = employeeRows.map((r) => ({
    id: r.id,
    employee_id: r.employee_id,
    full_name: r.full_name,
    factory: r.factory,
    line: r.line,
    team: r.team,
    employment_status: r.employment_status,
    hire_date: r.hire_date || null,
    status: r.status,
    total_trainings: Number(r.total_trainings),
    expired_count: Number(r.expired_count),
  }));

  const trainings = trainingRows.map((t) => {
    const exp = t.expiration_date ? String(t.expiration_date).slice(0, 10) : null;
    return {
      employee_id: t.employee_id,
      full_name: t.full_name,
      factory: t.factory,
      line: t.line,
      team: t.team,
      title: t.title,
      category: t.category,
      process_classification: t.process_classification,
      training_date: t.training_date ? String(t.training_date).slice(0, 10) : null,
      expiration_date: exp,
      cert_recert: normalizeCertRecert(t.cert_recert),
      take: t.take,
      trainer: t.trainer,
      cert_status: calcCertStatus({ remarks: t.remarks, expiration_date: exp }),
    };
  });

  return { employees, trainings };
}

module.exports = { employees, trainings, filters, trainingTitles, employeeTrainings, exportDirectory };
