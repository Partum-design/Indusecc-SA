/*
  Modo DEMO de INDUSECC OS.

  Sustituye al cliente de Supabase por uno simulado en memoria que guarda
  todo en localStorage del navegador. No hay login, no hay base de datos,
  no hay Storage ni llamadas a /api. Sirve solo para mostrar la plataforma.
*/
(function () {
  'use strict';

  var STORE_KEY = 'indusecc-demo-db-v1';
  var FILES_KEY = 'indusecc-demo-files-v1';
  var DEMO_USER = {
    id: '00000000-0000-4000-8000-000000000001',
    email: 'demo@indusecc.com.mx'
  };

  function nowIso() { return new Date().toISOString(); }
  function uuid() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return 'demo-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  function clone(value) { return value == null ? value : JSON.parse(JSON.stringify(value)); }

  function loadJson(key, fallback) {
    try { return JSON.parse(window.localStorage.getItem(key)) || fallback; } catch (err) { return fallback; }
  }
  function saveJson(key, value) {
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (err) { /* cuota llena: se queda en memoria */ }
  }

  var db = loadJson(STORE_KEY, {});
  var files = loadJson(FILES_KEY, {});

  if (!db.profiles || !db.profiles.length) {
    db.profiles = [{
      id: DEMO_USER.id,
      email: DEMO_USER.email,
      full_name: 'Usuario Demo',
      role: 'auditor',
      active: true,
      phone: '',
      department: 'Calidad',
      onboarded_at: nowIso(),
      created_at: nowIso()
    }];
  }
  function persist() { saveJson(STORE_KEY, db); }
  persist();

  function table(name) {
    if (!db[name]) db[name] = [];
    return db[name];
  }

  var UNIQUE_KEYS = {
    audit_findings: ['audit_id', 'clause_id'],
    audit_signatures: ['audit_id'],
    profiles: ['id']
  };

  function Query(tableName) {
    this.tableName = tableName;
    this.op = 'select';
    this.payload = null;
    this.filters = [];
    this.orderBy = null;
    this.limitN = null;
    this.mode = 'many';
    this.returning = false;
    this.upsertKeys = null;
  }

  Query.prototype.select = function () {
    if (this.op === 'select') return this;
    this.returning = true;
    return this;
  };
  Query.prototype.insert = function (rows) { this.op = 'insert'; this.payload = rows; return this; };
  Query.prototype.update = function (patch) { this.op = 'update'; this.payload = patch; return this; };
  Query.prototype.delete = function () { this.op = 'delete'; return this; };
  Query.prototype.upsert = function (rows, opts) {
    this.op = 'upsert';
    this.payload = rows;
    if (opts && opts.onConflict) this.upsertKeys = String(opts.onConflict).split(',');
    return this;
  };

  function addFilter(name, fn) {
    Query.prototype[name] = function (col, val) {
      this.filters.push(function (row) { return fn(row[col], val); });
      return this;
    };
  }
  addFilter('eq', function (a, b) { return a === b; });
  addFilter('neq', function (a, b) { return a !== b; });
  addFilter('lt', function (a, b) { return a != null && a < b; });
  addFilter('lte', function (a, b) { return a != null && a <= b; });
  addFilter('gt', function (a, b) { return a != null && a > b; });
  addFilter('gte', function (a, b) { return a != null && a >= b; });
  addFilter('is', function (a, b) { return b === null ? a == null : a === b; });
  addFilter('in', function (a, b) { return (b || []).indexOf(a) !== -1; });

  Query.prototype.order = function (col, opts) {
    this.orderBy = { col: col, asc: !(opts && opts.ascending === false) };
    return this;
  };
  Query.prototype.limit = function (n) { this.limitN = n; return this; };
  Query.prototype.range = function () { return this; };
  Query.prototype.single = function () { this.mode = 'single'; return this; };
  Query.prototype.maybeSingle = function () { this.mode = 'maybe'; return this; };

  Query.prototype.matches = function (row) {
    for (var i = 0; i < this.filters.length; i += 1) {
      if (!this.filters[i](row)) return false;
    }
    return true;
  };

  Query.prototype.run = function () {
    var rows = table(this.tableName);
    var self = this;
    var out = [];

    if (this.op === 'select') {
      out = rows.filter(function (r) { return self.matches(r); });
    } else if (this.op === 'insert') {
      var list = Array.isArray(this.payload) ? this.payload : [this.payload];
      out = list.map(function (item) {
        var row = Object.assign({ id: uuid(), created_at: nowIso(), updated_at: nowIso() }, clone(item));
        if (self.tableName === 'audits') {
          row = Object.assign({ status: 'in_progress', deleted_at: null, history: [] }, row);
        }
        rows.push(row);
        return row;
      });
    } else if (this.op === 'update') {
      rows.forEach(function (r) {
        if (self.matches(r)) {
          Object.assign(r, clone(self.payload), { updated_at: nowIso() });
          out.push(r);
        }
      });
    } else if (this.op === 'upsert') {
      var keys = this.upsertKeys || UNIQUE_KEYS[this.tableName] || ['id'];
      var items = Array.isArray(this.payload) ? this.payload : [this.payload];
      out = items.map(function (item) {
        var existing = rows.find(function (r) {
          return keys.every(function (k) { return r[k] === item[k]; });
        });
        if (existing) {
          Object.assign(existing, clone(item), { updated_at: nowIso() });
          return existing;
        }
        var row = Object.assign({ id: uuid(), created_at: nowIso(), updated_at: nowIso() }, clone(item));
        rows.push(row);
        return row;
      });
    } else if (this.op === 'delete') {
      db[this.tableName] = rows.filter(function (r) {
        if (self.matches(r)) { out.push(r); return false; }
        return true;
      });
    }

    if (this.op !== 'select') persist();
    if (this.op !== 'select' && !this.returning && this.mode === 'many') {
      return { data: null, error: null };
    }

    if (this.orderBy) {
      var col = this.orderBy.col;
      var dir = this.orderBy.asc ? 1 : -1;
      out = out.slice().sort(function (a, b) {
        if (a[col] === b[col]) return 0;
        return a[col] > b[col] ? dir : -dir;
      });
    }
    if (this.limitN != null) out = out.slice(0, this.limitN);
    out = clone(out);

    if (this.mode === 'single') {
      if (out.length !== 1) return { data: null, error: { message: 'Row not found' } };
      return { data: out[0], error: null };
    }
    if (this.mode === 'maybe') return { data: out[0] || null, error: null };
    return { data: out, error: null };
  };

  Query.prototype.then = function (resolve, reject) {
    var result;
    try { result = this.run(); } catch (err) { result = { data: null, error: { message: String(err) } }; }
    return Promise.resolve(result).then(resolve, reject);
  };

  function blobToDataUrl(blob) {
    return new Promise(function (resolve) {
      if (typeof blob === 'string') { resolve(blob); return; }
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { resolve(''); };
      reader.readAsDataURL(blob);
    });
  }

  function bucket(name) {
    return {
      upload: function (path, blob) {
        return blobToDataUrl(blob).then(function (dataUrl) {
          files[name + '/' + path] = dataUrl;
          saveJson(FILES_KEY, files);
          return { data: { path: path }, error: null };
        });
      },
      remove: function (paths) {
        (paths || []).forEach(function (p) { delete files[name + '/' + p]; });
        saveJson(FILES_KEY, files);
        return Promise.resolve({ data: [], error: null });
      },
      createSignedUrl: function (path) {
        var url = files[name + '/' + path];
        if (!url) return Promise.resolve({ data: null, error: { message: 'Archivo no disponible en modo demo' } });
        return Promise.resolve({ data: { signedUrl: url }, error: null });
      }
    };
  }

  var session = {
    access_token: 'demo-token',
    user: { id: DEMO_USER.id, email: DEMO_USER.email }
  };

  var client = {
    auth: {
      getSession: function () { return Promise.resolve({ data: { session: session }, error: null }); },
      getUser: function () { return Promise.resolve({ data: { user: session.user }, error: null }); },
      onAuthStateChange: function () { return { data: { subscription: { unsubscribe: function () {} } } }; },
      signOut: function () { return Promise.resolve({ error: null }); }
    },
    from: function (name) { return new Query(name); },
    rpc: function (name) {
      if (name === 'register_pdf_export') return Promise.resolve({ data: [{ allowed: true }], error: null });
      return Promise.resolve({ data: null, error: null });
    },
    storage: { from: bucket }
  };

  window.SUPABASE_CONFIG = { url: 'demo', anonKey: 'demo' };
  window.supabase = { createClient: function () { return client; } };
  window.APP_ROUTES = { login: 'demo.html', app: 'demo.html' };
  window.INDUSECC_DEMO = {
    reset: function () {
      window.localStorage.removeItem(STORE_KEY);
      window.localStorage.removeItem(FILES_KEY);
      window.location.reload();
    }
  };
}());
