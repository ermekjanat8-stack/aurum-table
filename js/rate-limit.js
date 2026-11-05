export function createAttemptLimiter({
  storage = null,
  now = Date.now,
  prefix = 'aurum:auth:',
} = {}) {
  const memory = new Map();
  return (action, { maximum = 6, windowMs = 60000 } = {}) => {
    const key = `${prefix}${action}`;
    const time = now();
    let attempts = memory.get(key) || [];
    try {
      const raw = storage?.getItem(key);
      if (raw !== null && raw !== undefined) {
        const persisted = JSON.parse(raw);
        if (Array.isArray(persisted)) attempts = persisted;
      }
    } catch {
      /* Недоступное хранилище не отключает ограничение в памяти. */
    }
    attempts = attempts.filter(
      (entry) => Number.isFinite(entry) && entry > time - windowMs && entry <= time,
    );
    if (attempts.length >= maximum)
      throw Object.assign(new Error('Too many local attempts'), { code: 'app/rate-limit' });
    attempts.push(time);
    memory.set(key, attempts);
    try {
      storage?.setItem(key, JSON.stringify(attempts));
    } catch {
      /* Ограничение продолжает работать в памяти. */
    }
  };
}
