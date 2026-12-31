// 변경이 없는 메시지에서도 추적 대상 경로를 검사한다. 전체 규칙 판정기는 변경 시에만 읽는다.
export const ruleFolder = { convention: 'shared/conventions', decision: 'shared/decisions' };
export const ruleFolders = Object.values(ruleFolder);
export const inRuleFolder = path => ruleFolders.some(folder => path.startsWith(folder + '/'));

export function validPath(value, folder = false) {
  if (typeof value !== 'string' || !value || /[:\\\0\r\n*?]/.test(value)) return false;
  const parts = (folder ? value.replace(/\/$/, '') : value).split('/');
  return parts.every(p => p && p !== '.' && p !== '..');
}
