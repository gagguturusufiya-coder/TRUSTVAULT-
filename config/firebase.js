const crypto = require('crypto');
const { Readable } = require('stream');
const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const { getEnv } = require('./env');

let firestoreInstance = null;
let bucketInstance = null;

/**
 * Lightweight in-memory Firestore + Storage adapter used ONLY in NODE_ENV === 'test'
 * so automated security tests run deterministically without external Firebase credentials.
 */
function createInMemoryFirebase() {
  const collections = new Map();
  const storageFiles = new Map();
  let txQueue = Promise.resolve();

  function getColMap(name) {
    if (!collections.has(name)) {
      collections.set(name, new Map());
    }
    return collections.get(name);
  }

  function cloneVal(v) {
    if (v instanceof Date) return new Date(v.getTime());
    if (Array.isArray(v)) return v.map(cloneVal);
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, val] of Object.entries(v)) {
        out[k] = cloneVal(val);
      }
      return out;
    }
    return v;
  }

  function compareValues(a, b) {
    const va = a instanceof Date ? a.getTime() : a;
    const vb = b instanceof Date ? b.getTime() : b;
    if (va < vb) return -1;
    if (va > vb) return 1;
    return 0;
  }

  function makeSnap(id, data) {
    return {
      id,
      exists: data !== undefined,
      data: () => (data !== undefined ? cloneVal(data) : undefined),
    };
  }

  function makeDocRef(colName, docId) {
    const id = docId || crypto.randomBytes(10).toString('hex');
    return {
      id,
      _colName: colName,
      async get() {
        const col = getColMap(colName);
        return makeSnap(id, col.get(id));
      },
      async set(data, options = {}) {
        const col = getColMap(colName);
        if (options.merge && col.has(id)) {
          col.set(id, { ...col.get(id), ...cloneVal(data) });
        } else {
          col.set(id, cloneVal(data));
        }
      },
      async create(data) {
        const col = getColMap(colName);
        if (col.has(id)) {
          const err = new Error('Document already exists');
          err.code = 6; // ALREADY_EXISTS (Firestore gRPC code)
          throw err;
        }
        col.set(id, cloneVal(data));
      },
      async update(data) {
        const col = getColMap(colName);
        if (!col.has(id)) {
          const err = new Error('Document not found');
          err.code = 5;
          throw err;
        }
        col.set(id, { ...col.get(id), ...cloneVal(data) });
      },
      async delete() {
        getColMap(colName).delete(id);
      },
    };
  }

  function makeQuery(colName, filters = [], orders = [], limitCount = null) {
    return {
      where(field, op, value) {
        return makeQuery(colName, [...filters, { field, op, value }], orders, limitCount);
      },
      orderBy(field, dir = 'asc') {
        return makeQuery(colName, filters, [...orders, { field, dir }], limitCount);
      },
      limit(n) {
        return makeQuery(colName, filters, orders, n);
      },
      async get() {
        const col = getColMap(colName);
        let docs = [];
        for (const [id, data] of col.entries()) {
          let match = true;
          for (const f of filters) {
            const val = data[f.field];
            if (f.op === '==' && val !== f.value) match = false;
            else if (f.op === '!=' && val === f.value) match = false;
            else if (f.op === 'in' && (!Array.isArray(f.value) || !f.value.includes(val))) {
              match = false;
            } else if (f.op === '<' && !(val < f.value)) match = false;
            else if (f.op === '<=' && !(val <= f.value)) match = false;
            else if (f.op === '>' && !(val > f.value)) match = false;
            else if (f.op === '>=' && !(val >= f.value)) match = false;
          }
          if (match) {
            docs.push(makeSnap(id, data));
          }
        }
        if (orders.length > 0) {
          docs.sort((a, b) => {
            for (const o of orders) {
              const cmp = compareValues(a.data()[o.field], b.data()[o.field]);
              if (cmp !== 0) return o.dir === 'desc' ? -cmp : cmp;
            }
            return 0;
          });
        }
        if (limitCount !== null) {
          docs = docs.slice(0, limitCount);
        }
        return {
          empty: docs.length === 0,
          size: docs.length,
          docs,
        };
      },
    };
  }

  const db = {
    collection(colName) {
      return {
        doc(docId) {
          return makeDocRef(colName, docId);
        },
        where(field, op, value) {
          return makeQuery(colName, [{ field, op, value }]);
        },
        orderBy(field, dir = 'asc') {
          return makeQuery(colName, [], [{ field, dir }]);
        },
        limit(n) {
          return makeQuery(colName, [], [], n);
        },
        async get() {
          return makeQuery(colName).get();
        },
      };
    },
    runTransaction(fn) {
      const run = () =>
        fn({
          get: (ref) => ref.get(),
          set: (ref, data, opts) => ref.set(data, opts),
          create: (ref, data) => ref.create(data),
          update: (ref, data) => ref.update(data),
          delete: (ref) => ref.delete(),
        });
      const next = txQueue.then(run, run);
      txQueue = next.catch(() => {});
      return next;
    },
    _clearAll() {
      collections.clear();
      storageFiles.clear();
    },
    _rawCollection(name) {
      return getColMap(name);
    },
  };

  const bucket = {
    name: 'test-firebase-bucket',
    file(filePath) {
      return {
        async save(buffer, opts = {}) {
          storageFiles.set(filePath, {
            buffer: Buffer.from(buffer),
            contentType: opts.contentType || 'application/octet-stream',
            metadata: opts.metadata || {},
          });
        },
        createReadStream() {
          const entry = storageFiles.get(filePath);
          if (!entry) {
            const s = new Readable({
              read() {
                this.destroy(new Error('No such object in Firebase Storage'));
              },
            });
            return s;
          }
          return Readable.from(entry.buffer);
        },
        async exists() {
          return [storageFiles.has(filePath)];
        },
        async delete({ ignoreNotFound } = {}) {
          if (!storageFiles.has(filePath) && !ignoreNotFound) {
            throw new Error('No such object in Firebase Storage');
          }
          storageFiles.delete(filePath);
        },
      };
    },
  };

  return { db, bucket };
}

/**
 * Initialize Firebase Admin SDK (Firestore + Storage) or in-memory test adapter.
 */
function initFirebase() {
  if (firestoreInstance && bucketInstance) {
    return { db: firestoreInstance, bucket: bucketInstance };
  }

  const env = getEnv();
  if (env.isTest) {
    const mem = createInMemoryFirebase();
    firestoreInstance = mem.db;
    bucketInstance = mem.bucket;
    return { db: firestoreInstance, bucket: bucketInstance };
  }

  if (getApps().length === 0) {
    const appOptions = {
      credential: cert({
        projectId: env.FIREBASE_PROJECT_ID,
        clientEmail: env.FIREBASE_CLIENT_EMAIL,
        privateKey: env.FIREBASE_PRIVATE_KEY,
      }),
    };
    if (env.FIREBASE_STORAGE_BUCKET) {
      appOptions.storageBucket = env.FIREBASE_STORAGE_BUCKET;
    }
    initializeApp(appOptions);
  }

  firestoreInstance = getFirestore();
  bucketInstance = env.FIREBASE_STORAGE_BUCKET ? getStorage().bucket() : null;
  return { db: firestoreInstance, bucket: bucketInstance };
}

function getDb() {
  if (!firestoreInstance) {
    initFirebase();
  }
  return firestoreInstance;
}

function getBucket() {
  if (!firestoreInstance) {
    initFirebase();
  }
  if (!bucketInstance) {
    throw new Error('Firebase Storage is not configured (FIREBASE_STORAGE_BUCKET is unset)');
  }
  return bucketInstance;
}

function resetFirebaseForTests() {
  if (firestoreInstance && typeof firestoreInstance._clearAll === 'function') {
    firestoreInstance._clearAll();
  }
}

function toDate(val) {
  if (!val) return null;
  if (val instanceof Date) return val;
  if (typeof val.toDate === 'function') return val.toDate();
  return new Date(val);
}

module.exports = {
  initFirebase,
  getDb,
  getBucket,
  resetFirebaseForTests,
  toDate,
};
