import { CONFIG } from './config.js';
import { cleanLines, lineKey, mergeLines, orderError } from './order-model.js';
import { getFirebase } from './firebase-config.js';

export function createCartStore({
  storage = () => globalThis.localStorage,
  getContext = getFirebase,
} = {}) {
  let state = {
      items: [],
      selected: [],
      uid: null,
      status: 'local',
      conflict: null,
      storageFailed: false,
    },
    generation = 0,
    writing = false,
    dirty = false,
    lastSession = null,
    guestTransfer = null,
    merging = false;
  const listeners = new Set();
  const key = (uid) => `aurum:cart:v1:${uid || 'guest'}`;
  function read(uid) {
    try {
      const value = JSON.parse(storage()?.getItem(key(uid)) || 'null');
      return value
        ? {
            items: cleanLines(value.items),
            selected: Array.isArray(value.selected)
              ? value.selected.slice(0, CONFIG.orders.maxDistinctItems)
              : [],
            pending: value.pending === true,
          }
        : { items: [], selected: [] };
    } catch {
      return { items: [], selected: [] };
    }
  }
  const notify = () => {
    for (const listener of listeners) listener(snapshot());
  };
  function clearGuest() {
    if (!guestTransfer) return;
    try {
      if (JSON.stringify(read(null).items) === JSON.stringify(guestTransfer))
        storage()?.removeItem(key(null));
    } catch {
      /* Сбой необязательного хранилища не блокирует аккаунт. */
    }
    guestTransfer = null;
  }
  const snapshot = () => structuredClone(state);
  function save() {
    try {
      storage()?.setItem(
        key(state.uid),
        JSON.stringify({
          items: state.items,
          selected: state.selected,
          pending:
            dirty || state.status === 'error' || state.status === 'syncing' || !!state.conflict,
        }),
      );
    } catch {
      state.storageFailed = true;
    }
    notify();
  }
  function setItems(items, selectNew = false) {
    if (merging) throw orderError('syncing');
    const previousKeys = state.items.map(lineKey);
    state.items = cleanLines(items);
    const keys = state.items.map(lineKey);
    state.selected = state.selected.filter((id) => keys.includes(id));
    if (selectNew)
      for (const id of keys)
        if (!previousKeys.includes(id) && state.selected.length < CONFIG.orders.maxDistinctItems)
          state.selected.push(id);
    dirty = true;
    save();
    void flush();
  }
  async function flush() {
    if (!state.uid || state.conflict || writing || !dirty) return;
    const uid = state.uid,
      current = generation,
      items = structuredClone(state.items);
    writing = true;
    dirty = false;
    state.status = 'syncing';
    notify();
    try {
      const { db, dbSdk } = await getContext();
      await dbSdk.setDoc(dbSdk.doc(db, 'carts', uid), {
        items,
        updatedAt: dbSdk.serverTimestamp(),
      });
      if (current === generation) {
        state.status = 'synced';
        clearGuest();
        save();
      }
    } catch {
      if (current === generation) {
        dirty = true;
        state.status = 'error';
      } else if (state.uid && dirty && state.status !== 'error') void flush();
    } finally {
      writing = false;
      if (current === generation) {
        notify();
        if (dirty && state.status !== 'error') void flush();
      }
    }
  }
  Object.assign(state, read(null));
  return {
    snapshot,
    subscribe(listener) {
      listeners.add(listener);
      listener(snapshot());
      return () => listeners.delete(listener);
    },
    add(line) {
      const next = [...state.items],
        index = next.findIndex((item) => lineKey(item) === lineKey(line));
      if (index >= 0)
        next[index] = { ...line, quantity: Math.min(10, next[index].quantity + line.quantity) };
      else next.push(line);
      setItems(next, true);
    },
    addMany(lines) {
      const next = structuredClone(state.items);
      for (const line of cleanLines(lines)) {
        const index = next.findIndex((value) => lineKey(value) === lineKey(line));
        if (index < 0) next.push(line);
        else next[index] = { ...line, quantity: next[index].quantity + line.quantity };
      }
      setItems(cleanLines(next), true);
    },
    forget(uid) {
      try {
        storage()?.removeItem(key(uid));
      } catch {
        /* Очистка памяти выполняется и при запрете localStorage. */
      }
      if (state.uid === uid) {
        generation++;
        dirty = false;
        merging = false;
        guestTransfer = null;
        state = { ...state, uid: null, items: [], selected: [], conflict: null, status: 'local' };
        notify();
      }
    },
    update(id, patch) {
      setItems(state.items.map((line) => (lineKey(line) === id ? { ...line, ...patch } : line)));
    },
    remove(id) {
      setItems(state.items.filter((line) => lineKey(line) !== id));
    },
    select(id, selected) {
      const next = new Set(state.selected);
      if (selected) next.add(id);
      else next.delete(id);
      if (next.size > CONFIG.orders.maxDistinctItems) throw orderError('selection');
      state.selected = [...next];
      save();
    },
    consume(items) {
      const remaining = state.items
        .map((line) => ({
          ...line,
          quantity:
            line.quantity - (items.find((item) => lineKey(item) === lineKey(line))?.quantity || 0),
        }))
        .filter((line) => line.quantity > 0);
      setItems(remaining);
    },
    acceptOrder(items) {
      state.items = cleanLines(items);
      state.selected = state.items.map(lineKey).slice(0, CONFIG.orders.maxDistinctItems);
      state.status = 'synced';
      dirty = false;
      save();
    },
    async syncSession(session) {
      lastSession = session;
      const uid = session?.profile && !session.profile.blocked ? session.user?.uid : null;
      if (uid === state.uid && state.status !== 'error') return;
      const current = ++generation;
      merging = true;
      state.status = 'syncing';
      state.conflict = null;
      notify();
      if (!uid) {
        state = { ...state, ...read(null), uid: null, status: 'local' };
        dirty = false;
        merging = false;
        notify();
        return;
      }
      const guest = state.uid ? [] : state.items;
      guestTransfer = guest.length ? structuredClone(guest) : null;
      let local;
      try {
        const saved = read(uid);
        local = mergeLines(saved.pending ? saved.items : [], guest);
      } catch {
        local = guest;
      }
      state = {
        ...state,
        uid,
        items: local,
        selected: local.map(lineKey).slice(0, CONFIG.orders.maxDistinctItems),
      };
      save();
      try {
        const { db, dbSdk } = await getContext();
        const reference = dbSdk.doc(db, 'carts', uid);
        const remote = await dbSdk.getDocFromServer(reference);
        if (current !== generation) return;
        const remoteItems = remote.exists() ? cleanLines(remote.data().items) : [];
        try {
          state.items = mergeLines(remoteItems, local);
        } catch {
          state.conflict = { local, remote: remoteItems };
          state.status = 'conflict';
          save();
          return;
        }
        state.selected = state.items.map(lineKey).slice(0, CONFIG.orders.maxDistinctItems);
        if (JSON.stringify(state.items) === JSON.stringify(remoteItems)) {
          state.status = 'synced';
          dirty = false;
          clearGuest();
          save();
          return;
        }
        dirty = true;
        save();
        await flush();
      } catch {
        if (current === generation) {
          state.status = 'error';
          dirty = true;
          save();
        }
      } finally {
        if (current === generation) merging = false;
      }
    },
    resolveConflict(which) {
      const items = state.conflict?.[which];
      if (!items) return;
      state.conflict = null;
      setItems(items);
    },
    retry() {
      if (state.conflict) return;
      if (lastSession) return this.syncSession(lastSession);
      dirty = true;
      return flush();
    },
  };
}
export const cartStore = createCartStore();
