import { badInput } from './errors.js';

// 요청 본문 검사: 허용하지 않은 필드가 오면 거절합니다. (role 같은 값을 몰래 보내는 것 방지)
export function body(req, allowed, { required = [] } = {}) {
  const b = req.body;
  if (b === undefined && required.length === 0) return {};
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw badInput();
  const extra = Object.keys(b).filter(k => !allowed.includes(k));
  if (extra.length) throw badInput(`허용하지 않는 항목입니다: ${extra.join(', ')}`);
  const missing = required.filter(k => b[k] === undefined || b[k] === null || b[k] === '');
  if (missing.length) throw badInput(`필수 항목이 없습니다: ${missing.join(', ')}`);
  return b;
}
export function id(value) {
  if (!/^[1-9]\d{0,9}$/.test(String(value))) throw badInput('id 형식이 올바르지 않습니다.');
  return Number(value);
}
export function str(value, label, min, max) {
  if (typeof value !== 'string') throw badInput(`${label}은(는) 문자열이어야 합니다.`);
  const v = value.trim();
  if (v.length < min || v.length > max) throw badInput(`${label}은(는) ${min}~${max}자여야 합니다.`);
  return v;
}
export function int(value, label, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) throw badInput(`${label}은(는) ${min}~${max} 사이 정수여야 합니다.`);
  return value;
}
export function date(value, label) {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw badInput(`${label}은(는) 날짜 형식(ISO 8601)이어야 합니다.`);
  return new Date(value).toISOString();
}
