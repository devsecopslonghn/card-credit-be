import { hashPassword } from "../server/auth.js";
import { emitKeypressEvents } from "node:readline";
let password = "";
if (process.stdin.isTTY) {
  process.stdout.write(
    "Mật khẩu chủ tài khoản (tối thiểu 12 ký tự, không hiển thị): ",
  );
  emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on(
    "keypress",
    (text: string, key: { name?: string; ctrl?: boolean }) => {
      if (key.ctrl && key.name === "c") process.exit(1);
      if (key.name === "return") {
        process.stdin.setRawMode(false);
        process.stdin.pause();
        finish();
      } else if (key.name === "backspace") password = password.slice(0, -1);
      else if (text && !key.ctrl && !text.startsWith("\u001b"))
        password += text;
    },
  );
} else {
  process.stdin.setEncoding("utf8");
  for await (const part of process.stdin) password += part;
  password = password.replace(/\r?\n$/, "");
  finish();
}
function finish() {
  if (password.length < 12 || password.length > 256) {
    console.error("\nMật khẩu cần 12–256 ký tự.");
    process.exitCode = 1;
    return;
  }
  console.log(`\nOWNER_PASSWORD_HASH=${hashPassword(password)}`);
}
