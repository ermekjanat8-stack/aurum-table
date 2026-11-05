export function normalizeName(value) {
  return typeof value === 'string' ? value.normalize('NFKC').replace(/\s+/gu, ' ').trim() : '';
}

export function normalizeEmail(value) {
  return typeof value === 'string' ? value.normalize('NFKC').trim().toLowerCase() : '';
}

export function normalizePhone(value) {
  if (typeof value !== 'string' || /[^\d+()\s-]/u.test(value)) return '';
  let digits = value.replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('8')) digits = `7${digits.slice(1)}`;
  return /^7\d{10}$/.test(digits) ? `+${digits}` : '';
}

export function isEmail(value) {
  return (
    typeof value === 'string' &&
    value.length <= 254 &&
    /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/u.test(value)
  );
}

export function passwordStrength(value) {
  if (typeof value !== 'string' || !value.length) return 0;
  let score = value.length >= 12 ? 1 : 0;
  if (value.length >= 16) score += 1;
  if (/\p{Ll}/u.test(value) && /\p{Lu}/u.test(value)) score += 1;
  if (/\d/u.test(value) && /[^\p{L}\p{N}]/u.test(value)) score += 1;
  return Math.min(4, score);
}

export function isStrongPassword(value) {
  return (
    typeof value === 'string' && value.length >= 12 && value.length <= 128 && !/\p{Cc}/u.test(value)
  );
}

export function validateRegistration(input, { withPassword = true } = {}) {
  const values = {
    name: normalizeName(input.name),
    email: normalizeEmail(input.email),
    phone: normalizePhone(input.phone),
    consent: input.consent === true,
  };
  const errors = {};
  if (values.name.length < 2 || values.name.length > 80 || /\p{Cc}/u.test(values.name))
    errors.name = 'validationName';
  if (withPassword && !isEmail(values.email)) errors.email = 'validationEmail';
  if (!values.phone) errors.phone = 'validationPhone';
  if (withPassword && !isStrongPassword(input.password)) errors.password = 'validationPassword';
  if (withPassword && input.password !== input.confirmPassword)
    errors.confirmPassword = 'validationPasswordMatch';
  if (!values.consent) errors.consent = 'validationConsent';
  return { valid: Object.keys(errors).length === 0, values, errors };
}

export function requireValidProfile(input, options) {
  const result = validateRegistration(input, options);
  if (!result.valid)
    throw Object.assign(new Error('Invalid profile fields'), {
      code: 'app/validation',
      fields: result.errors,
    });
  return result.values;
}
