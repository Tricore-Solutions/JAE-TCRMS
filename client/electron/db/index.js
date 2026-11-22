'use strict';

const pool = require('./pool');
const store = require('./store');
const auth = require('./auth');
const users = require('./users');
const purge = require('./purge');
const { apiError } = require('./helpers');

const isDev = process.env.NODE_ENV === 'development';

// In development, re-load mutable db modules on each call so Electron picks up
// code changes without a full app restart (Vite HMR only refreshes the UI).
// Also refresh shared helpers so new exports are picked up — but never clear
// auth/pool/store (those hold the live session and DB connection).
const HOT_RELOAD_DEPS = [
  './helpers',
  './trainings',
  './reports',
  './public',
  './import',
  './employees',
  './audit',
];

function loadModule(relPath) {
  if (isDev) {
    for (const dep of HOT_RELOAD_DEPS) {
      try { delete require.cache[require.resolve(dep)]; } catch (_) { /* ignore */ }
    }
    try { delete require.cache[require.resolve(relPath)]; } catch (_) { /* ignore */ }
  }
  return require(relPath);
}

function trainings() { return loadModule('./trainings'); }
function reports() { return loadModule('./reports'); }
function publicApi() { return loadModule('./public'); }
function importer() { return loadModule('./import'); }
function employeesMod() { return loadModule('./employees'); }

// ---- Connection / setup ops --------------------------------------------------

async function getDb() {
  return store.getDbConfig();
}

async function status() {
  return { configured: pool.isConfigured() };
}

async function testDb(payload) {
  await pool.testConnection(payload || {});
  return true;
}

async function setDb(payload) {
  await pool.setPool(payload || {});
  store.setDbConfig(pool.normalizeConfig(payload || {}));
  purge.start();
  return { configured: true };
}

async function clearDb() {
  purge.stop();
  auth.clearCurrentUser();
  await pool.closePool();
  store.clearDbConfig();
  store.clearSession();
  return { cleared: true };
}

const handlers = {
  // connection / setup
  'config.getDb': getDb,
  'config.setDb': setDb,
  'config.clearDb': clearDb,
  'db.test': testDb,
  'db.status': status,

  // auth
  'auth.login': (p) => auth.login(p),
  'auth.me': () => auth.me(),
  'auth.logout': () => auth.logout(),

  // employees
  'employees.list': (p) => employeesMod().list(p),
  'employees.filters': () => employeesMod().filters(),
  'employees.get': (p) => employeesMod().get(p),
  'employees.create': (p) => employeesMod().create(p),
  'employees.update': (p) => employeesMod().update(p),
  'employees.remove': (p) => employeesMod().remove(p),
  'employees.archived': () => employeesMod().archived(),
  'employees.restore': (p) => employeesMod().restore(p),
  'employees.deletePermanent': (p) => employeesMod().deletePermanent(p),
  'employees.bulkArchive': (p) => employeesMod().bulkArchive(p),
  'employees.bulkRestore': (p) => employeesMod().bulkRestore(p),
  'employees.bulkDelete': (p) => employeesMod().bulkDelete(p),

  // trainings
  'trainings.list': (p) => trainings().list(p),
  'trainings.summary': () => trainings().summary(),
  'trainings.categories': () => trainings().categories(),
  'trainings.titles': () => trainings().titles(),
  'trainings.get': (p) => trainings().get(p),
  'trainings.create': (p) => trainings().create(p),
  'trainings.update': (p) => trainings().update(p),
  'trainings.remove': (p) => trainings().remove(p),
  'trainings.archived': () => trainings().archived(),
  'trainings.restore': (p) => trainings().restore(p),
  'trainings.deletePermanent': (p) => trainings().deletePermanent(p),
  'trainings.bulkArchive': (p) => trainings().bulkArchive(p),
  'trainings.bulkRestore': (p) => trainings().bulkRestore(p),
  'trainings.bulkDelete': (p) => trainings().bulkDelete(p),
  'trainings.import': (p) => importer().importExcel(p),

  // users
  'users.list': () => users.list(),
  'users.get': (p) => users.get(p),
  'users.create': (p) => users.create(p),
  'users.update': (p) => users.update(p),
  'users.remove': (p) => users.remove(p),

  // reports
  'reports.overview': () => reports().overview(),
  'reports.byCategory': () => reports().byCategory(),
  'reports.byFactory': () => reports().byFactory(),
  'reports.expiring': (p) => reports().expiring(p),
  'reports.auditLogs': (p) => reports().auditLogs(p),
  'reports.recordLogs': (p) => reports().recordLogs(p),
  'reports.exportTrainings': (p) => reports().exportTrainings(p),
  'reports.takesPerMonth': () => reports().takesPerMonth(),
  'reports.byCategoryPerMonth': () => reports().byCategoryPerMonth(),

  // public / viewer
  'public.employees': (p) => publicApi().employees(p),
  'public.trainings': (p) => publicApi().trainings(p),
  'public.filters': () => publicApi().filters(),
  'public.trainingTitles': () => publicApi().trainingTitles(),
  'public.employeeTrainings': (p) => publicApi().employeeTrainings(p),
  'public.exportDirectory': () => publicApi().exportDirectory(),
};

async function call(op, payload) {
  const handler = handlers[op];
  if (!handler) throw apiError(`Unknown operation: ${op}`, 400);
  return handler(payload);
}

// Called from main once the app is ready.
async function bootstrap() {
  const p = await pool.initFromStore();
  if (p) purge.start();
  return !!p;
}

module.exports = { call, bootstrap };
