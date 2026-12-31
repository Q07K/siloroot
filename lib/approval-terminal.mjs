import fs from 'node:fs';
export const show = s => JSON.stringify(s).replace(/[\p{Cf}\x7f-\x9f\u2028\u2029]/gu,
  c=>'\\u{'+c.codePointAt(0).toString(16)+'}');
export function display(text) {
  for (const [i,line] of text.split('\n').entries()) console.log(String(i+1).padStart(5),show(line));
}
// 동기 입력으로 한 줄만 읽는다. Windows 콘솔에서 비동기 읽기가 남아 있으면
// 터미널 모드를 복원할 때 다음 Enter까지 멈출 수 있다.
function ask(prompt) {
  const bytes = Buffer.alloc(1024);
  let used = 0;
  process.stdout.write(prompt);
  try {
    while (used < bytes.length) {
      if (fs.readSync(0,bytes,used,1,null) !== 1) throw Error('cancel');
      const b = bytes[used];
      if (b === 13 || b === 10) {
        process.stdout.write('\n');
        return Buffer.from(bytes.subarray(0,used));
      }
      if (b === 8 || b === 127) {
        if (used) do { used--; } while (used && (bytes[used]&192) === 128);
        continue;
      }
      if (b < 32) throw Error('cancel');
      used++;
    }
    throw Error('input too long');
  } finally { bytes.fill(0); }
}

export function operator() {
  if (!process.stdin.isTTY || !process.stdout.isTTY || process.env.CODEX_THREAD_ID ||
      process.env.CLAUDECODE || process.env.CLAUDE_SESSION_ID)
    throw Error('terminal');
}

export async function confirmReview(confirmation,first,commit,needsPassword=true,secretLabel) {
  operator();
  let password,answer;
  try {
    const raw = process.stdin.isRaw;
    process.stdin.setRawMode(true);
    try {
      answer = ask('입력은 화면에 표시되지 않습니다. 승인하려면 '+confirmation+' 입력 > ').toString();
      if (answer !== confirmation) throw Error('cancel');
      if (needsPassword) password = ask(secretLabel??(first ? '새 승인 암호 (12바이트 이상) > ' : '승인 암호 > '));
      if (needsPassword && !password.length) throw Error('password');
      if (first) {
        const again = ask('새 승인 암호 확인 > ');
        try { if (!again.equals(password)) throw Error('password'); }
        finally { again.fill(0); }
      }
    } finally { process.stdin.setRawMode(!!raw); }
    return await commit(answer,password);
  } finally { password?.fill(0); }
}
